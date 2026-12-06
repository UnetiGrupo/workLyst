// Tests del QuotaGuard (HU-05, spec 002).
// El backend no tiene runner de tests configurado (sin vitest/jest), así que este
// archivo es ejecutable directamente con ts-node:
//   pnpm --filter @worklyst/backend exec ts-node -r tsconfig-paths/register src/services/agent/__tests__/QuotaGuard.test.ts
//
// Corre contra una base SQLite temporal (aísla los tests de la BD de desarrollo):
// las variables de entorno se fijan ANTES de requerir cualquier módulo que toque
// la BD, porque el driver se elige al cargar src/config/db.ts.

import path from 'path';
import os from 'os';

process.env.DB_TYPE = 'sqlite';
process.env.DB_FILENAME = path.join(
  os.tmpdir(),
  `worklyst-agent-quota-test-${process.pid}-${Date.now()}.sqlite`
);

type QuotaGuardModule = typeof import('../quota/QuotaGuard');
type DbModule = typeof import('../../../config/db');

// Requires diferidos: el módulo de BD debe cargarse DESPUÉS de fijar las variables.
const { QuotaGuard } = require('../quota/QuotaGuard') as QuotaGuardModule;
const db = require('../../../config/db').default as DbModule['default'];
const { ejecutar, obtener } = require('../../../config/db') as DbModule;

// Entradas de log capturadas (logger falso inyectado en QuotaGuard).
interface CapturedLog {
  event?: string;
  scope?: string;
  quotaDate?: string;
  [key: string]: unknown;
}

let passed = 0;
const failures: string[] = [];

function assert(condition: boolean, message: string): void {
  if (!condition) throw new Error(message);
}

async function test(name: string, fn: () => Promise<void>): Promise<void> {
  try {
    await fn();
    passed += 1;
    console.log(`  ✓ ${name}`);
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    failures.push(`${name}: ${detail}`);
    console.error(`  ✗ ${name}: ${detail}`);
  }
}

const USER_A = '11111111-1111-4111-8111-111111111111';
const USER_B = '22222222-2222-4222-8222-222222222222';
const USER_C = '33333333-3333-4333-8333-333333333333';
const USER_D = '44444444-4444-4444-8444-444444444444';
const USER_E = '55555555-5555-4555-8555-555555555555';

// Crea agent_usage con la misma DDL que inicializarTablas.
async function crearTablaUsage(): Promise<void> {
  await ejecutar(`
    CREATE TABLE IF NOT EXISTS agent_usage (
        id VARCHAR(36) PRIMARY KEY,
        user_id VARCHAR(36) NOT NULL,
        day DATE NOT NULL,
        calls INTEGER DEFAULT 0,
        tokens_in INTEGER DEFAULT 0,
        tokens_out INTEGER DEFAULT 0,
        UNIQUE(user_id, day)
    )
  `);
}

async function main(): Promise<void> {
  console.log('\nQuotaGuard (HU-05)');

  await db.conectar();
  await crearTablaUsage();

  await test('límite por usuario agotado: canCall() devuelve false y loggea quota_exceeded scope=user', async () => {
    const logs: CapturedLog[] = [];
    const guard = new QuotaGuard({
      userLimit: 2,
      globalLimit: 500,
      logger: { log: (entry: CapturedLog) => logs.push(entry) } as never,
    });

    // 2 llamadas registradas hoy para USER_A (límite = 2)
    const today = guard.getToday();
    await ejecutar(
      `INSERT INTO agent_usage (id, user_id, day, calls, tokens_in, tokens_out) VALUES ($1, $2, $3, 2, 10, 20)`,
      ['u1', USER_A, today]
    );

    assert((await guard.canCall(USER_A)) === false, 'canCall debía devolver false con el límite de usuario agotado');
    assert(logs.length === 1, `esperaba 1 log, llegaron ${logs.length}`);
    assert(logs[0].event === 'quota_exceeded', `event incorrecto: ${logs[0].event}`);
    assert(logs[0].scope === 'user', `scope incorrecto: ${logs[0].scope}`);
    assert(logs[0].quotaDate === today, `quotaDate incorrecto: ${logs[0].quotaDate}`);

    // Otro usuario sin consumo sigue teniendo permiso (el límite es por usuario)
    assert((await guard.canCall(USER_B)) === true, 'otro usuario sin consumo debía poder llamar');
  });

  await test('límite global agotado: canCall() devuelve false y loggea quota_exceeded scope=global', async () => {
    const logs: CapturedLog[] = [];
    const guard = new QuotaGuard({
      userLimit: 40,
      globalLimit: 3,
      logger: { log: (entry: CapturedLog) => logs.push(entry) } as never,
    });

    const today = guard.getToday();
    // USER_A ya tiene 2 (del test anterior); añade 1 a USER_B → suma global = 3
    await ejecutar(
      `INSERT INTO agent_usage (id, user_id, day, calls, tokens_in, tokens_out) VALUES ($1, $2, $3, 1, 5, 5)`,
      ['u2', USER_B, today]
    );

    // USER_C no ha consumido nada pero el total global llegó al límite
    assert((await guard.canCall(USER_C)) === false, 'canCall debía devolver false con el límite global agotado');
    assert(logs.length === 1, `esperaba 1 log, llegaron ${logs.length}`);
    assert(logs[0].scope === 'global', `scope incorrecto: ${logs[0].scope}`);
  });

  await test('recordCall() incrementa contadores correctamente (UPSERT por usuario y día)', async () => {
    const guard = new QuotaGuard({ userLimit: 40, globalLimit: 500 });

    await guard.recordCall(USER_C, 100, 200);
    await guard.recordCall(USER_C, 50, 25);

    const row = (await obtener(
      `SELECT calls, tokens_in, tokens_out FROM agent_usage WHERE user_id = $1`,
      [USER_C]
    )) as { calls: unknown; tokens_in: unknown; tokens_out: unknown } | undefined;

    assert(row !== undefined, 'no se creó la fila de agent_usage');
    assert(Number(row!.calls) === 2, `calls esperaba 2, llegó ${row!.calls}`);
    assert(Number(row!.tokens_in) === 150, `tokens_in esperaba 150, llegó ${row!.tokens_in}`);
    assert(Number(row!.tokens_out) === 225, `tokens_out esperaba 225, llegó ${row!.tokens_out}`);

    // Sin usage del provider: 0/0 sigue sumando la llamada
    await guard.recordCall(USER_C, 0, 0);
    const after = (await obtener(`SELECT calls FROM agent_usage WHERE user_id = $1`, [USER_C])) as {
      calls: unknown;
    };
    assert(Number(after.calls) === 3, `calls tras 0/0 esperaba 3, llegó ${after.calls}`);
  });

  await test('getUsage() devuelve el uso del usuario y el global', async () => {
    const guard = new QuotaGuard({ userLimit: 40, globalLimit: 500 });
    const usage = await guard.getUsage(USER_C);
    assert(usage.userCalls === 3, `userCalls esperaba 3, llegó ${usage.userCalls}`);
    assert(usage.userLimit === 40, `userLimit incorrecto: ${usage.userLimit}`);
    assert(usage.globalCalls === 3 + 2 + 1, `globalCalls esperaba 6, llegó ${usage.globalCalls}`);
    assert(usage.globalLimit === 500, `globalLimit incorrecto: ${usage.globalLimit}`);
  });

  // ── Reserva atómica (auditoría v2): checkAndReserve / refundCall / recordUsage ──

  await test('checkAndReserve es atómico: verifica e incrementa el contador en el mismo turno', async () => {
    const guard = new QuotaGuard({ userLimit: 2, globalLimit: 500 });

    // Reserva 1: permitida y el contador YA quedó incrementado (antes del LLM)
    const first = await guard.checkAndReserve(USER_D);
    assert(first.allowed === true, 'la primera reserva debía permitirse');
    assert(first.scope === null, `scope incorrecto: ${String(first.scope)}`);
    const row1 = (await obtener(
      `SELECT calls FROM agent_usage WHERE user_id = $1`,
      [USER_D]
    )) as { calls?: unknown } | undefined;
    assert(
      row1 !== undefined && Number(row1.calls) === 1,
      `calls tras la reserva esperaba 1, llegó ${row1 ? String(row1.calls) : 'sin fila'}`
    );

    // Reserva 2: permitida → 2
    const second = await guard.checkAndReserve(USER_D);
    assert(second.allowed === true, 'la segunda reserva debía permitirse');

    // Reserva 3: límite de usuario agotado → denegada con scope 'user' y SIN incrementar
    const third = await guard.checkAndReserve(USER_D);
    assert(third.allowed === false, 'la tercera reserva debía denegarse (límite = 2)');
    assert(third.scope === 'user', `scope incorrecto: ${String(third.scope)}`);
    const row2 = (await obtener(`SELECT calls FROM agent_usage WHERE user_id = $1`, [USER_D])) as {
      calls?: unknown;
    };
    assert(
      Number(row2.calls) === 2,
      `la reserva denegada no debía incrementar el contador; calls: ${String(row2.calls)}`
    );
  });

  await test('límite global agotado: checkAndReserve deniega con scope=global sin incrementar', async () => {
    // El total global acumulado por los tests previos (2+1+3+2) supera 5.
    const guard = new QuotaGuard({ userLimit: 40, globalLimit: 5 });
    const reservation = await guard.checkAndReserve(USER_E);
    assert(reservation.allowed === false, 'debía denegarse por límite global agotado');
    assert(reservation.scope === 'global', `scope incorrecto: ${String(reservation.scope)}`);
    const row = (await obtener(`SELECT calls FROM agent_usage WHERE user_id = $1`, [USER_E])) as {
      calls?: unknown;
    } | undefined;
    assert(row === undefined, 'la reserva denegada no debía crear fila');
  });

  await test('refundCall libera la reserva sin crear filas nuevas ni bajar de 0', async () => {
    const guard = new QuotaGuard({ userLimit: 40, globalLimit: 500 });

    // Sin fila para USER_E (la reserva global del test anterior falló): no-op
    await guard.refundCall(USER_E);
    const noRow = (await obtener(`SELECT calls FROM agent_usage WHERE user_id = $1`, [USER_E])) as {
      calls?: unknown;
    } | undefined;
    assert(noRow === undefined, 'refundCall no debía crear una fila nueva');

    // Con reserva: refund devuelve el contador a 0 sin tocar tokens
    await guard.checkAndReserve(USER_E);
    await guard.refundCall(USER_E);
    const row = (await obtener(
      `SELECT calls, tokens_in, tokens_out FROM agent_usage WHERE user_id = $1`,
      [USER_E]
    )) as { calls?: unknown; tokens_in?: unknown; tokens_out?: unknown };
    assert(Number(row.calls) === 0, `calls tras refund esperaba 0, llegó ${String(row.calls)}`);
    assert(
      Number(row.tokens_in) === 0 && Number(row.tokens_out) === 0,
      'refund no debía tocar tokens_in/tokens_out'
    );
  });

  await test('recordUsage suma tokens sin volver a incrementar calls', async () => {
    const guard = new QuotaGuard({ userLimit: 40, globalLimit: 500 });
    await guard.checkAndReserve(USER_E); // calls = 1
    await guard.recordUsage(USER_E, 100, 50);
    const row = (await obtener(
      `SELECT calls, tokens_in, tokens_out FROM agent_usage WHERE user_id = $1`,
      [USER_E]
    )) as { calls?: unknown; tokens_in?: unknown; tokens_out?: unknown };
    assert(
      Number(row.calls) === 1,
      `recordUsage no debía incrementar calls; llegó ${String(row.calls)}`
    );
    assert(
      Number(row.tokens_in) === 100 && Number(row.tokens_out) === 50,
      `tokens incorrectos: ${JSON.stringify(row)}`
    );
  });

  await test('si agent_usage no existe, canCall() devuelve true (fail-open)', async () => {
    // Tabla eliminada: cualquier lectura lanza "no such table".
    await ejecutar(`DROP TABLE agent_usage`);

    const logs: CapturedLog[] = [];
    const guard = new QuotaGuard({
      userLimit: 0, // 0 permitiría 0 llamadas si la lectura funcionara
      globalLimit: 0,
      logger: { log: (entry: CapturedLog) => logs.push(entry) } as never,
    });

    assert(
      (await guard.canCall(USER_A)) === true,
      'canCall debía devolver true (fail-open) sin la tabla agent_usage'
    );
    assert(logs.length === 0, `no debía loggearse quota_exceeded; llegaron ${logs.length}`);

    // El registro también es fail-open: no lanza aunque la tabla no exista
    await guard.recordCall(USER_A, 1, 1);

    // getUsage devuelve ceros sin lanzar
    const usage = await guard.getUsage(USER_A);
    assert(usage.userCalls === 0 && usage.globalCalls === 0, 'getUsage debía devolver ceros');
  });

  console.log(`\n${passed} tests OK, ${failures.length} fallos`);
  if (failures.length > 0) {
    console.error('FALLOS:\n' + failures.map((f) => `  - ${f}`).join('\n'));
    process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error('Error fatal en los tests de QuotaGuard:', error);
  process.exitCode = 1;
});
