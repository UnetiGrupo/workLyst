// QuotaGuard (HU-05, spec 002): control de cuota diaria del agente free-tier.
//
// Reglas de diseño:
// - Límites configurables: AGENT_DAILY_LIMIT_PER_USER (default 40) por usuario y
//   AGENT_GLOBAL_DAILY_LIMIT (default 500) para todo el sistema, por día.
// - Los contadores viven en la tabla agent_usage (por usuario y día) y sobreviven
//   reinicios del backend.
// - "Hoy" se calcula en la zona AGENT_QUOTA_TIMEZONE (default UTC) en Node con
//   Intl: funciona igual en Postgres y SQLite (la fecha se guarda como
//   YYYY-MM-DD) sin depender del soporte de zonas del driver.
// - FAIL-OPEN: si la lectura de agent_usage falla (tabla inexistente, error de
//   BD), se PERMITE la llamada y solo se loggea el error. Nunca bloquea al
//   usuario por un fallo de la propia guardia.
// - Concurrencia (auditorías spec 002): con SQLite no existe SELECT ...
//   FOR UPDATE, así que las operaciones de cuota de cada usuario se serializan
//   con un mutex en memoria (Map<userId, Promise>). El flujo del servicio es
//   ATÓMICO respecto a la race check+registro: checkAndReserve() verifica los
//   límites e INCREMENTA el contador dentro del MISMO turno del mutex, ANTES
//   de llamar al LLM. Ya no existe la ventana residual entre canCall() y
//   recordCall(): dos requests concurrentes no pueden superar el límite
//   leyendo el mismo contador. Si el LLM no consume tokens, refundCall()
//   libera la reserva; el consumo real de tokens se registra con
//   recordUsage(). canCall()/recordCall() quedan como helpers simples para
//   usos fuera del flujo de petición (y para los tests).

import { obtener, ejecutar } from '../../../config/db';
import { randomUUID } from 'crypto';
import { AgentLogger } from '../logging/AgentLogger';

// Alcance del límite agotado (para el log quota_exceeded).
export type QuotaScope = 'user' | 'global';

// Uso de cuota de un usuario (contrato para el frontend o logs).
export interface QuotaUsage {
  userCalls: number;
  userLimit: number;
  globalCalls: number;
  globalLimit: number;
}

// Resultado de una reserva atómica de cuota (checkAndReserve).
// - allowed: true → el contador YA quedó incrementado (reserva realizada).
// - allowed: false → scope indica qué límite agotado ('user' | 'global').
// - scope null solo con allowed: true (o fail-open, en cuyo caso NO se
//   reservó: refundCall es no-op seguro ante ese caso).
export interface QuotaReservation {
  allowed: boolean;
  scope: 'user' | 'global' | null;
}

// Dependencias inyectables (tests). Por defecto usa la BD real y las variables
// de entorno AGENT_*.
export interface QuotaGuardDeps {
  obtener?: typeof obtener;
  ejecutar?: typeof ejecutar;
  logger?: AgentLogger;
  userLimit?: number;
  globalLimit?: number;
  timezone?: string;
}

// Formatea la fecha actual (YYYY-MM-DD) en la zona indicada. Si la zona es
// inválida, cae a UTC (comportamiento equivalente a NOW() del servidor UTC).
function currentDay(timezone: string): string {
  const format = (zone: string): string =>
    new Intl.DateTimeFormat('en-CA', {
      timeZone: zone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date());
  try {
    return format(timezone);
  } catch {
    return format('UTC');
  }
}

function toNumber(value: unknown): number {
  const n = Number(value ?? 0);
  return Number.isFinite(n) ? n : 0;
}

// Guardia de cuota del agente. Aplica los límites diarios por usuario y
// globales persistidos en agent_usage.
export class QuotaGuard {
  private readonly obtenerFn: typeof obtener;
  private readonly ejecutarFn: typeof ejecutar;
  private readonly logger: AgentLogger;
  private readonly userLimit: number;
  private readonly globalLimit: number;
  private readonly timezone: string;

  constructor(deps?: QuotaGuardDeps) {
    this.obtenerFn = deps?.obtener ?? obtener;
    this.ejecutarFn = deps?.ejecutar ?? ejecutar;
    this.logger = deps?.logger ?? new AgentLogger();
    this.userLimit = deps?.userLimit ?? Number(process.env.AGENT_DAILY_LIMIT_PER_USER || 40);
    this.globalLimit = deps?.globalLimit ?? Number(process.env.AGENT_GLOBAL_DAILY_LIMIT || 500);
    this.timezone = deps?.timezone ?? (process.env.AGENT_QUOTA_TIMEZONE || 'UTC');
  }

  // Mutex por usuario (opción B de la auditoría, spec 002): serializa las
  // operaciones de cuota de cada userId encadenándolas sobre una Promise en
  // este Map. Así dos requests concurrentes del mismo usuario leen/escriben
  // agent_usage sin entrelazarse (con SQLite no hay SELECT ... FOR UPDATE).
  private readonly locks = new Map<string, Promise<unknown>>();

  // Ejecuta `operation` esperando su turno en la cola del usuario. Si la
  // operación anterior falló, esta se ejecuta igualmente (la cola nunca
  // propaga errores hacia las siguientes).
  private runSerialized<T>(userId: string, operation: () => Promise<T>): Promise<T> {
    const previous = this.locks.get(userId) ?? Promise.resolve();
    const run = previous.then(operation);
    // Lo que se encola NUNCA rechaza: un fallo de una operación de cuota
    // (fail-open) no debe romper las siguientes de la misma cola.
    const queued = run.then(
      () => undefined,
      () => undefined
    );
    this.locks.set(userId, queued);
    // Si esta era la última operación de la cola, libera la entrada del Map.
    void queued.then(() => {
      if (this.locks.get(userId) === queued) {
        this.locks.delete(userId);
      }
    });
    return run;
  }

  // Devuelve el día actual (YYYY-MM-DD) según la zona configurada.
  // Expuesto para tests y para el log quota_exceeded.
  getToday(): string {
    return currentDay(this.timezone);
  }

  /**
   * Indica si el usuario aún puede llamar al LLM hoy. Fail-open: cualquier
   * error de BD permite la llamada. Serializado por usuario (mutex Map<userId,
   * Promise>): las lecturas de contadores no se entrelazan entre requests.
   *
   * @deprecated Usar `checkAndReserve()` en su lugar: verifica los límites e
   * incrementa el contador en el mismo turno del mutex (reserva atómica),
   * cerrando la race check+registro que este método deja abierta. canCall()
   * queda como helper de solo lectura para usos fuera del flujo de petición.
   */
  async canCall(userId: string): Promise<boolean> {
    return await this.runSerialized(userId, () => this.canCallInner(userId));
  }

  // Reserva ATÓMICA de cuota (auditoría v2, spec 002): verifica los límites e
  // incrementa el contador DENTRO del mismo turno del mutex por usuario, ANTES
  // de llamar al LLM. Cierra la race de canCall()+recordCall(): dos requests
  // concurrentes del mismo usuario ya no pueden pasar la verificación leyendo
  // el mismo contador, porque el segundo lee el contador YA incrementado.
  // - allowed: true → contador incrementado (la petición consumió el turno).
  // - allowed: false → scope 'user' | 'global' indica el límite agotado.
  // - tokensIn/tokensOut: estimación de tokens de la llamada; se reservan junto
  //   al turno al crear la fila del día (0 por defecto; el consumo REAL se
  //   registra después con recordUsage(), firma consistente con este método).
  // Fail-open: cualquier fallo de BD PERMITE la llamada sin reservar
  // (refundCall es no-op seguro en ese caso).
  async checkAndReserve(userId: string, tokensIn = 0, tokensOut = 0): Promise<QuotaReservation> {
    return await this.runSerialized(userId, () => this.checkAndReserveInner(userId, tokensIn, tokensOut));
  }

  private async checkAndReserveInner(
    userId: string,
    tokensIn = 0,
    tokensOut = 0
  ): Promise<QuotaReservation> {
    let day: string;
    try {
      day = this.getToday();

      // Límite por usuario: llamadas registradas hoy para este userId.
      const userRow = (await this.obtenerFn(
        `SELECT calls FROM agent_usage WHERE user_id = $1 AND day = $2`,
        [userId, day]
      )) as { calls?: unknown } | undefined;
      const userCalls = toNumber(userRow?.calls);
      if (userCalls >= this.userLimit) {
        this.logQuotaExceeded(userId, 'user', day);
        return { allowed: false, scope: 'user' };
      }

      // Límite global: suma de llamadas de TODOS los usuarios hoy.
      const globalRow = (await this.obtenerFn(
        `SELECT COALESCE(SUM(calls), 0) AS total FROM agent_usage WHERE day = $1`,
        [day]
      )) as { total?: unknown } | undefined;
      const globalCalls = toNumber(globalRow?.total);
      if (globalCalls >= this.globalLimit) {
        this.logQuotaExceeded(userId, 'global', day);
        return { allowed: false, scope: 'global' };
      }
    } catch (error) {
      // Fail-open: la guardia nunca bloquea por su propio fallo (sin reserva).
      console.error('QuotaGuard: fallo leyendo agent_usage, se permite la llamada (fail-open):', error);
      return { allowed: true, scope: null };
    }

    // Reserva: incrementa el contador ANTES de ejecutar el LLM. Los tokens
    // estimados de la llamada quedan sembrados al crear la fila del día
    // (best-effort: si el UPSERT falla se permite igual, sin reserva).
    try {
      await this.ejecutarFn(
        `INSERT INTO agent_usage (id, user_id, day, calls, tokens_in, tokens_out)
         VALUES ($1, $2, $3, 1, $4, $5)
         ON CONFLICT(user_id, day) DO UPDATE SET
           calls = agent_usage.calls + 1`,
        [
          randomUUID(),
          userId,
          day,
          Math.max(0, Math.floor(tokensIn)),
          Math.max(0, Math.floor(tokensOut)),
        ]
      );
    } catch (error) {
      console.error('QuotaGuard: fallo reservando la cuota en agent_usage (fail-open):', error);
    }
    return { allowed: true, scope: null };
  }

  // Libera una reserva (checkAndReserve) cuando la petición NO consumió tokens
  // del LLM: decrementa calls sin crear filas nuevas (MAX(..., 0) evita
  // contadores negativos y filas fantasma). Fail-open: no lanza.
  async refundCall(userId: string): Promise<void> {
    await this.runSerialized(userId, () => this.refundCallInner(userId));
  }

  private async refundCallInner(userId: string): Promise<void> {
    try {
      const day = this.getToday();
      await this.ejecutarFn(
        `UPDATE agent_usage SET calls = MAX(calls - 1, 0) WHERE user_id = $1 AND day = $2`,
        [userId, day]
      );
    } catch (error) {
      // La liberación es best-effort: nunca rompe la respuesta del agente.
      console.error('QuotaGuard: fallo liberando la reserva en agent_usage:', error);
    }
  }

  // Registra el consumo de tokens de una llamada YA RESERVADA: suma tokens
  // sin volver a incrementar calls (la reserva ya lo hizo). Fail-open: no lanza.
  async recordUsage(userId: string, tokensIn: number, tokensOut: number): Promise<void> {
    await this.runSerialized(userId, () => this.recordUsageInner(userId, tokensIn, tokensOut));
  }

  private async recordUsageInner(userId: string, tokensIn: number, tokensOut: number): Promise<void> {
    try {
      const day = this.getToday();
      await this.ejecutarFn(
        `UPDATE agent_usage
         SET tokens_in = tokens_in + $1, tokens_out = tokens_out + $2
         WHERE user_id = $3 AND day = $4`,
        [Math.max(0, Math.floor(tokensIn)), Math.max(0, Math.floor(tokensOut)), userId, day]
      );
    } catch (error) {
      // El registro de tokens es best-effort: nunca rompe la respuesta.
      console.error('QuotaGuard: fallo registrando tokens en agent_usage:', error);
    }
  }

  private async canCallInner(userId: string): Promise<boolean> {
    try {
      const day = this.getToday();

      // Límite por usuario: llamadas registradas hoy para este userId.
      const userRow = (await this.obtenerFn(
        `SELECT calls FROM agent_usage WHERE user_id = $1 AND day = $2`,
        [userId, day]
      )) as { calls?: unknown } | undefined;
      const userCalls = toNumber(userRow?.calls);
      if (userCalls >= this.userLimit) {
        this.logQuotaExceeded(userId, 'user', day);
        return false;
      }

      // Límite global: suma de llamadas de TODOS los usuarios hoy.
      const globalRow = (await this.obtenerFn(
        `SELECT COALESCE(SUM(calls), 0) AS total FROM agent_usage WHERE day = $1`,
        [day]
      )) as { total?: unknown } | undefined;
      const globalCalls = toNumber(globalRow?.total);
      if (globalCalls >= this.globalLimit) {
        this.logQuotaExceeded(userId, 'global', day);
        return false;
      }

      return true;
    } catch (error) {
      // Fail-open: la guardia nunca bloquea por su propio fallo.
      console.error('QuotaGuard: fallo leyendo agent_usage, se permite la llamada (fail-open):', error);
      return true;
    }
  }

  // Registra una llamada al LLM (UPSERT por user_id + day). Fail-open: no lanza.
  // Serializado por usuario: los incrementos no se entrelazan con lecturas de
  // canCall() de otras requests del mismo usuario.
  async recordCall(userId: string, tokensIn: number, tokensOut: number): Promise<void> {
    await this.runSerialized(userId, () => this.recordCallInner(userId, tokensIn, tokensOut));
  }

  private async recordCallInner(userId: string, tokensIn: number, tokensOut: number): Promise<void> {
    try {
      const day = this.getToday();
      await this.ejecutarFn(
        `INSERT INTO agent_usage (id, user_id, day, calls, tokens_in, tokens_out)
         VALUES ($1, $2, $3, 1, $4, $5)
         ON CONFLICT(user_id, day) DO UPDATE SET
           calls = agent_usage.calls + 1,
           tokens_in = agent_usage.tokens_in + excluded.tokens_in,
           tokens_out = agent_usage.tokens_out + excluded.tokens_out`,
        [randomUUID(), userId, day, Math.max(0, Math.floor(tokensIn)), Math.max(0, Math.floor(tokensOut))]
      );
    } catch (error) {
      // El registro es best-effort: nunca rompe la respuesta del agente.
      console.error('QuotaGuard: fallo registrando el consumo en agent_usage:', error);
    }
  }

  // Uso actual del usuario (para el frontend o logs). Fail-open: ceros ante error.
  async getUsage(userId: string): Promise<QuotaUsage> {
    const empty: QuotaUsage = {
      userCalls: 0,
      userLimit: this.userLimit,
      globalCalls: 0,
      globalLimit: this.globalLimit,
    };
    try {
      const day = this.getToday();
      const userRow = (await this.obtenerFn(
        `SELECT calls FROM agent_usage WHERE user_id = $1 AND day = $2`,
        [userId, day]
      )) as { calls?: unknown } | undefined;
      const globalRow = (await this.obtenerFn(
        `SELECT COALESCE(SUM(calls), 0) AS total FROM agent_usage WHERE day = $1`,
        [day]
      )) as { total?: unknown } | undefined;
      return {
        userCalls: toNumber(userRow?.calls),
        userLimit: this.userLimit,
        globalCalls: toNumber(globalRow?.total),
        globalLimit: this.globalLimit,
      };
    } catch (error) {
      console.error('QuotaGuard: fallo leyendo el uso de agent_usage:', error);
      return empty;
    }
  }

  // Read-only quota status for the user and global counters (does NOT
  // increment anything). Used by the agent health check to report how much
  // quota remains. Fail-open: zeros on DB error, same as getUsage().
  async getUserQuotaStatus(userId: string): Promise<{
    used: number;
    limit: number;
    remaining: number;
    globalUsed: number;
    globalLimit: number;
    globalRemaining: number;
  }> {
    try {
      const day = this.getToday();

      // Per-user calls registered today.
      const userRow = (await this.obtenerFn(
        `SELECT calls FROM agent_usage WHERE user_id = $1 AND day = $2`,
        [userId, day]
      )) as { calls?: unknown } | undefined;
      const userUsed = toNumber(userRow?.calls);

      // Global calls: sum across ALL users today.
      const globalRow = (await this.obtenerFn(
        `SELECT COALESCE(SUM(calls), 0) AS total FROM agent_usage WHERE day = $1`,
        [day]
      )) as { total?: unknown } | undefined;
      const globalUsed = toNumber(globalRow?.total);

      return {
        used: userUsed,
        limit: this.userLimit,
        remaining: Math.max(0, this.userLimit - userUsed),
        globalUsed,
        globalLimit: this.globalLimit,
        globalRemaining: Math.max(0, this.globalLimit - globalUsed),
      };
    } catch (error) {
      console.error('QuotaGuard: fallo leyendo el estado de cuota (fail-open):', error);
      return {
        used: 0,
        limit: this.userLimit,
        remaining: this.userLimit,
        globalUsed: 0,
        globalLimit: this.globalLimit,
        globalRemaining: this.globalLimit,
      };
    }
  }

  // Log quota_exceeded en logs/agent.jsonl (userId hasheado, alcance y fecha).
  private logQuotaExceeded(userId: string, scope: QuotaScope, day: string): void {
    this.logger.log({
      timestamp: new Date().toISOString(),
      requestId: randomUUID(),
      userIdHash: AgentLogger.hashUserId(userId),
      provider: 'quota',
      iterations: 0,
      toolCalls: [],
      latencyMs: 0,
      mode: 'basic',
      event: 'quota_exceeded',
      scope,
      quotaDate: day,
    });
  }
}
