import { AllProvidersFailedError, ModelRouter, NoProvidersAvailableError } from './providers/ModelRouter';
import { ToolCall } from './providers/types';
import { ToolExecutor } from './tools/ToolExecutor';
import { DescriptionImprover, MIN_DESCRIPTION_LENGTH } from './tools/DescriptionImprover';
import { tryFastPath, FastPathDeps } from './fastPath';
import { QuotaGuard } from './quota/QuotaGuard';
import { AgentLogger } from './logging/AgentLogger';
import { SessionManager } from './session/SessionManager';
import { AgentLoop, LoopStreamEvent } from './loop/AgentLoop';
import { FallbackOrchestrator } from './fallback/FallbackOrchestrator';
import { ToolCache } from './tools/ToolCache';
import { randomUUID } from 'crypto';

// Resultado del procesamiento de un mensaje del usuario
export interface AgentChatResult {
  reply: string;
  provider: string;
  // Modelo realmente usado por el proveedor (opcional para no romper el frontend actual).
  model?: string;
  toolCallsUsed: string[];
  // Modo de la respuesta (HU-05): full = LLM, fastpath = determinista sin LLM,
  // basic = degradado sin cuota/proveedores (provider 'fallback-db').
  mode?: 'full' | 'fastpath' | 'basic';
  // Sesión de conversación (siempre presente: creada o reutilizada).
  sessionId: string;
}

// Eventos del stream del agente (contrato de POST /api/agent/chat/stream).
// - meta: primera información de sesión/proveedor, antes del primer token.
// - token: delta incremental de la respuesta.
// - tool: progreso de ejecución de una herramienta (start/end).
// - done: respuesta final persistida (authoritative; reemplaza los tokens parciales).
// - error: fallo tras haber empezado el stream (antes del primer evento se lanza).
export type AgentStreamEvent =
  | { type: 'meta'; sessionId: string; provider: string; model?: string }
  | { type: 'token'; delta: string }
  | { type: 'tool'; name: string; status: 'start' | 'end'; args?: Record<string, unknown> }
  | {
      type: 'done';
      reply: string;
      provider: string;
      model?: string;
      toolCallsUsed: string[];
      mode: 'full' | 'fastpath' | 'basic';
    }
  | { type: 'error'; message: string };

// Opciones del procesamiento en streaming.
export interface StreamProcessOptions {
  // Señal externa: la ruta SSE la aborta si el cliente cierra la conexión.
  signal?: AbortSignal;
}

// Habilitar mejora automática de descripciones al crear proyectos (configurable
// vía AGENT_AUTO_IMPROVE)
const AUTO_IMPROVE = process.env.AGENT_AUTO_IMPROVE !== 'false';

// Dependencias inyectables del servicio (para tests y evals con MockProvider).
export interface AgentServiceDeps {
  router?: ModelRouter;
  toolExecutor?: Pick<ToolExecutor, 'execute'>;
  descriptionImprover?: Pick<DescriptionImprover, 'improve'>;
  logger?: AgentLogger;
  // Dependencias del fast-path (HU-04): por defecto usa el toolExecutor del
  // servicio para compartir el ToolCache.
  fastPath?: FastPathDeps;
  // Guardia de cuota (HU-05): por defecto usa agent_usage + variables AGENT_*.
  quotaGuard?: QuotaGuard;
  // Caché de respuestas del agente (modo full): evita repetir la llamada al
  // LLM para mensajes (casi) idénticos. Por defecto, un ToolCache propio.
  toolCache?: ToolCache;
}

// Orquestador del agente: resuelve sesión, aplica cuota y fast-path, ejecuta el
// loop de tool calls (AgentLoop), degrada a modo básico (FallbackOrchestrator) y
// persiste el intercambio (SessionManager). Refactor de auditoría (spec 002):
// la lógica de sesión/loop/fallback vive en sus propios módulos.
export class AgentService {
  private router: ModelRouter;
  private toolExecutor: Pick<ToolExecutor, 'execute'>;
  private descriptionImprover: Pick<DescriptionImprover, 'improve'>;
  private logger: AgentLogger;
  private fastPathDeps?: FastPathDeps;
  private quotaGuard: QuotaGuard;
  private toolCache: ToolCache;
  private sessions: SessionManager;
  private agentLoop: AgentLoop;
  private fallbacks: FallbackOrchestrator;

  constructor(deps?: AgentServiceDeps) {
    this.router = deps?.router ?? new ModelRouter();
    this.toolExecutor = deps?.toolExecutor ?? new ToolExecutor();
    this.descriptionImprover = deps?.descriptionImprover ?? new DescriptionImprover();
    this.logger = deps?.logger ?? new AgentLogger();
    // Por defecto el fast-path usa el MISMO toolExecutor del servicio para
    // compartir el ToolCache entre el fast-path y el loop con LLM.
    this.fastPathDeps = deps?.fastPath ?? { toolExecutor: this.toolExecutor };
    // Cuota (HU-05): por defecto persistida en agent_usage con límites AGENT_*.
    this.quotaGuard = deps?.quotaGuard ?? new QuotaGuard();
    // Caché de respuestas (modo full): por defecto una instancia propia; en
    // tests/evals puede inyectarse una compartida o simulada.
    this.toolCache = deps?.toolCache ?? new ToolCache();

    this.sessions = new SessionManager({
      chatForSummary: async (messages) => {
        // Sin tools: la llamada de resumen no puede ejecutar acciones
        const { response } = await this.router.chat(messages);
        return response.content ?? null;
      },
    });
    this.agentLoop = new AgentLoop({
      router: this.router,
      executeToolCall: (toolCall, userId) => this.executeToolCall(toolCall, userId),
    });
    this.fallbacks = new FallbackOrchestrator({
      toolExecutor: this.toolExecutor,
      logger: this.logger,
      persistExchange: (sessionId, message, reply) =>
        this.sessions.persistExchange(sessionId, message, reply),
    });
  }

  // Entrada de log estándar del orquestador: concentra los campos comunes
  // (requestId, userId hasheado, sesión, proveedor, iteraciones, latencia).
  private logRequest(params: {
    requestId: string;
    startedAt: number;
    userId: string;
    sessionId: string;
    provider: string;
    model?: string;
    iterations: number;
    toolCalls: string[];
    mode: 'full' | 'fastpath' | 'basic';
    error?: string;
  }): void {
    this.logger.log({
      timestamp: new Date().toISOString(),
      requestId: params.requestId,
      userIdHash: AgentLogger.hashUserId(params.userId),
      sessionId: params.sessionId,
      provider: params.provider,
      ...(params.model && { model: params.model }),
      iterations: params.iterations,
      toolCalls: params.toolCalls,
      latencyMs: Date.now() - params.startedAt,
      mode: params.mode,
      ...(params.error !== undefined && { error: params.error }),
    });
  }

  // Procesa un mensaje del usuario y devuelve la respuesta final del agente.
  // Si viene sessionId se reutiliza (validando ownership); si no, se crea una nueva.
  async processMessage(
    userId: string,
    message: string,
    sessionId?: string
  ): Promise<AgentChatResult> {
    const requestId = randomUUID();
    const startedAt = Date.now();
    let iterations = 0;
    let usedProvider = 'none';
    let usedModel: string | undefined;

    // Resolución de sesión: sessionId ajeno o inexistente lanza
    // SessionNotFoundError (404).
    const { sessionId: resolvedSessionId, summary: sessionSummary } = await this.sessions.resolve(
      userId,
      sessionId
    );

    // HU-05: reserva ATÓMICA de cuota ANTES del fast-path y del loop (verifica
    // límites e incrementa el contador en el mismo turno del mutex; cierra la
    // race check+registro de la auditoría).
    const reservation = await this.quotaGuard.checkAndReserve(userId);

    // HU-04: fast-path determinista para consultas de lectura simples (sin LLM).
    // Como la reserva es previa y el fast-path NO consume LLM, se libera de
    // inmediato para no cobrar respuestas sin LLM (refundCall es no-op seguro
    // si la reserva fue fail-open sin fila).
    const fastPath = await tryFastPath(userId, message, this.fastPathDeps);
    if (fastPath) {
      if (reservation.allowed) {
        await this.quotaGuard.refundCall(userId);
      }
      await this.sessions.persistExchange(resolvedSessionId, message, fastPath.reply);

      this.logRequest({
        requestId,
        startedAt,
        userId,
        sessionId: resolvedSessionId,
        provider: 'fastpath',
        iterations: 0,
        toolCalls: fastPath.toolCallsUsed,
        mode: 'fastpath',
      });

      return {
        reply: fastPath.reply,
        provider: 'fastpath',
        toolCallsUsed: fastPath.toolCallsUsed,
        mode: 'fastpath',
        sessionId: resolvedSessionId,
      };
    }

    // Caché de respuestas: si el usuario repite un mensaje (casi) igual dentro
    // del TTL, se sirve la respuesta previa sin llamar al LLM. Solo aplica a
    // peticiones que llegarían al modo full (no fast-path): si el fast-path
    // aplicó, arriba ya se retornó y el caché ni se consulta.
    // Nota: getCachedResponse devuelve solo el texto de la respuesta (sin las
    // tool calls que la produjeron), por eso se registra toolCalls vacío.
    const cachedResponse = this.toolCache.getCachedResponse(userId, message);
    if (cachedResponse) {
      console.info(`[AgentService] Cache hit for user ${userId}`);

      // Log del request: no hubo llamada al LLM ni iteraciones del loop.
      this.logRequest({
        requestId,
        startedAt,
        userId,
        sessionId: resolvedSessionId,
        provider: 'cache',
        iterations: 0,
        toolCalls: [],
        mode: 'full',
      });

      // Persistir en el historial para que la conversación siga siendo coherente.
      await this.sessions.persistExchange(resolvedSessionId, message, cachedResponse);

      return {
        reply: cachedResponse,
        provider: 'cache',
        toolCallsUsed: [],
        mode: 'full',
        sessionId: resolvedSessionId,
      };
    }

    // HU-05: cuota agotada (usuario o global, reserva denegada) y el fast-path
    // no aplica. Modo básico sin LLM; la reserva no se realizó, no hay que
    // liberar ni registrar nada.
    if (!reservation.allowed) {
      const basicReply = await this.fallbacks.fallback(userId, message, resolvedSessionId, {
        requestId,
        startedAt,
        iterations: 0,
        cause: 'quota_exceeded',
      });
      return {
        reply: basicReply,
        provider: 'fallback-db',
        mode: 'basic',
        toolCallsUsed: [],
        sessionId: resolvedSessionId,
      };
    }

    const history = await this.sessions.loadHistory(resolvedSessionId, userId);

    // HU-05: acumulador de consumo de tokens de TODAS las llamadas al LLM de
    // esta petición (incluye reinicios por fallo de proveedor).
    let usageTokensIn = 0;
    let usageTokensOut = 0;
    const onUsage = (usage: { tokensIn?: number; tokensOut?: number }): void => {
      usageTokensIn += usage.tokensIn ?? 0;
      usageTokensOut += usage.tokensOut ?? 0;
    };

    try {
      const messages = await this.sessions.buildInitialMessages(userId, message, history, sessionSummary);

      const result = await this.agentLoop.run({
        userId,
        messages,
        onIteration: () => {
          iterations += 1;
        },
        onProviderUsed: (provider, model) => {
          usedProvider = provider;
          if (model) usedModel = model;
        },
        onUsage,
      });

      // AC HU-04 (auditoría): paso posterior determinista — si el usuario pidió
      // "mejora la descripción", la propuesta se agrega a la respuesta final.
      // Se ejecuta ANTES de persistir para que el follow-up "sí, aplícala" vea
      // la propuesta en el historial. No consume iteraciones del loop.
      const finalReply = await this.maybeImproveDescriptionPostStep(userId, message, result.reply);

      // HU-05: los tokens reales del LLM se registran sobre la reserva ya
      // hecha (recordUsage NO vuelve a incrementar calls).
      await this.quotaGuard.recordUsage(userId, usageTokensIn, usageTokensOut);

      await this.sessions.persistExchange(resolvedSessionId, message, finalReply);

      // Guardar la respuesta en caché: el modo aquí es siempre "full" (los
      // errores y el modo basic se manejan en el catch, que no cachéa).
      this.toolCache.setCachedResponse(userId, message, finalReply, result.toolCallsUsed);
      console.info(`[AgentService] Cached response for user ${userId}`);

      this.logRequest({
        requestId,
        startedAt,
        userId,
        sessionId: resolvedSessionId,
        provider: usedProvider,
        model: usedModel,
        iterations,
        toolCalls: result.toolCallsUsed,
        mode: 'full',
      });

      return {
        reply: finalReply,
        provider: result.provider,
        ...(result.model && { model: result.model }),
        toolCallsUsed: result.toolCallsUsed,
        mode: 'full',
        sessionId: resolvedSessionId,
      };
    } catch (error) {
      // HU-05 + auditoría: si TODOS los proveedores fallaron o NO hay ninguno
      // registrado (NoProvidersAvailableError), degrada a modo básico en vez
      // de propagar el error (la app sigue respondiendo 200).
      if (error instanceof AllProvidersFailedError || error instanceof NoProvidersAvailableError) {
        // Sin tokens del LLM: libera la reserva (el intento no consumió nada).
        // Con tokens parciales ya consumidos: se registran sobre la reserva.
        if (usageTokensIn === 0 && usageTokensOut === 0) {
          await this.quotaGuard.refundCall(userId);
        } else {
          await this.quotaGuard.recordUsage(userId, usageTokensIn, usageTokensOut);
        }
        const basicReply = await this.fallbacks.fallback(userId, message, resolvedSessionId, {
          requestId,
          startedAt,
          iterations,
          cause: error,
        });
        return {
          reply: basicReply,
          provider: 'fallback-db',
          mode: 'basic',
          toolCallsUsed: [],
          sessionId: resolvedSessionId,
        };
      }

      this.logRequest({
        requestId,
        startedAt,
        userId,
        sessionId: resolvedSessionId,
        provider: usedProvider,
        model: usedModel,
        iterations,
        toolCalls: [],
        mode: 'full',
        error: error instanceof Error ? error.message : String(error),
      });
      throw error;
    }
  }

  // Procesa un mensaje del usuario en streaming: emite eventos AgentStreamEvent
  // (meta → token/tool → done) conforme se produce la respuesta.
  // - La resolución de sesión ocurre ANTES de emitir cualquier evento: sessionId
  //   ajeno lanza SessionNotFoundError y la ruta responde 404 como JSON (no SSE).
  // - El loop con LLM vive en AgentLoop.runStream (primera iteración con
  //   streaming, siguientes con chat(); SIN reinicio del loop en streaming:
  //   ver comentario de AgentLoop).
  // - Un fallo antes del primer evento se propaga (la ruta responde JSON); un
  //   fallo a mitad de stream se emite como evento error.
  async *streamProcessMessage(
    userId: string,
    message: string,
    sessionId?: string,
    options?: StreamProcessOptions
  ): AsyncGenerator<AgentStreamEvent> {
    const requestId = randomUUID();
    const startedAt = Date.now();
    let iterations = 0;
    let usedProvider = 'none';
    let usedModel: string | undefined;
    let eventsEmitted = false;

    const { sessionId: resolvedSessionId, summary: sessionSummary } = await this.sessions.resolve(
      userId,
      sessionId
    );

    // HU-05: reserva ATÓMICA de cuota ANTES del fast-path y del loop (cierra
    // la race check+registro de la auditoría).
    const reservation = await this.quotaGuard.checkAndReserve(userId);

    // HU-04: fast-path determinista (sin LLM). Ocurre antes del deadline y de
    // cualquier evento; la reserva previa no consumió LLM, se libera.
    const fastPath = await tryFastPath(userId, message, this.fastPathDeps);
    if (fastPath) {
      if (reservation.allowed) {
        await this.quotaGuard.refundCall(userId);
      }
      yield { type: 'meta', sessionId: resolvedSessionId, provider: 'fastpath' };
      yield { type: 'token', delta: fastPath.reply };

      await this.sessions.persistExchange(resolvedSessionId, message, fastPath.reply);

      this.logRequest({
        requestId,
        startedAt,
        userId,
        sessionId: resolvedSessionId,
        provider: 'fastpath',
        iterations: 0,
        toolCalls: fastPath.toolCallsUsed,
        mode: 'fastpath',
      });

      yield {
        type: 'done',
        reply: fastPath.reply,
        provider: 'fastpath',
        toolCallsUsed: fastPath.toolCallsUsed,
        mode: 'fastpath',
      };
      return;
    }

    // Caché de respuestas: si el usuario repite un mensaje (casi) igual dentro
    // del TTL, se emite la respuesta previa sin llamar al LLM. Solo aplica a
    // peticiones que llegarían al modo full (no fast-path). Nota:
    // getCachedResponse devuelve solo el texto (sin las tool calls originales),
    // por eso se emite toolCallsUsed vacío.
    const cachedResponse = this.toolCache.getCachedResponse(userId, message);
    if (cachedResponse) {
      console.info(`[AgentService] Stream cache hit for user ${userId}`);

      yield { type: 'meta', sessionId: resolvedSessionId, provider: 'cache' };
      yield { type: 'token', delta: cachedResponse };

      await this.sessions.persistExchange(resolvedSessionId, message, cachedResponse);

      this.logRequest({
        requestId,
        startedAt,
        userId,
        sessionId: resolvedSessionId,
        provider: 'cache',
        iterations: 0,
        toolCalls: [],
        mode: 'full',
      });

      yield {
        type: 'done',
        reply: cachedResponse,
        provider: 'cache',
        toolCallsUsed: [],
        mode: 'full',
      };
      return;
    }

    // HU-05: cuota agotada (reserva denegada) y el fast-path no aplica: modo
    // básico en streaming; no hubo reserva que liberar ni tokens que registrar.
    if (!reservation.allowed) {
      const basicReply = await this.fallbacks.fallback(userId, message, resolvedSessionId, {
        requestId,
        startedAt,
        iterations: 0,
        cause: 'quota_exceeded',
      });

      yield { type: 'meta', sessionId: resolvedSessionId, provider: 'fallback-db' };
      yield { type: 'token', delta: basicReply };
      yield {
        type: 'done',
        reply: basicReply,
        provider: 'fallback-db',
        toolCallsUsed: [],
        mode: 'basic',
      };
      return;
    }

    const history = await this.sessions.loadHistory(resolvedSessionId, userId);

    // HU-05: acumulador de consumo de tokens de TODAS las llamadas al LLM.
    let usageTokensIn = 0;
    let usageTokensOut = 0;
    const onUsage = (usage: { tokensIn?: number; tokensOut?: number }): void => {
      usageTokensIn += usage.tokensIn ?? 0;
      usageTokensOut += usage.tokensOut ?? 0;
    };

    const loopIterator = this.agentLoop.runStream({
      userId,
      messages: await this.sessions.buildInitialMessages(userId, message, history, sessionSummary),
      onIteration: () => {
        iterations += 1;
      },
      onProviderUsed: (provider, model) => {
        usedProvider = provider;
        if (model) usedModel = model;
      },
      onUsage,
      signal: options?.signal,
    });
    let loopFinished = false;

    try {
      let next = await loopIterator.next();
      while (!next.done) {
        const event = next.value as LoopStreamEvent;
        if (event.type === 'selected') {
          // meta se emite una sola vez, antes del primer token/tool.
          if (!eventsEmitted) {
            eventsEmitted = true;
            yield {
              type: 'meta',
              sessionId: resolvedSessionId,
              provider: event.provider,
              ...(event.model && { model: event.model }),
            };
          }
        } else if (event.type === 'token') {
          eventsEmitted = true;
          yield { type: 'token', delta: event.delta };
        } else {
          eventsEmitted = true;
          yield { type: 'tool', name: event.name, status: event.status, ...(event.args && { args: event.args }) };
        }
        next = await loopIterator.next();
      }
      loopFinished = true;

      const loopResult = next.value;

      // AC HU-04 (auditoría): paso posterior determinista de mejora de
      // descripción (compartido con processMessage; no consume iteraciones).
      const finalReply = await this.maybeImproveDescriptionPostStep(userId, message, loopResult.reply);

      // HU-05: los tokens reales del LLM se registran sobre la reserva ya
      // hecha (recordUsage NO vuelve a incrementar calls).
      await this.quotaGuard.recordUsage(userId, usageTokensIn, usageTokensOut);

      await this.sessions.persistExchange(resolvedSessionId, message, finalReply);

      // Guardar la respuesta en caché solo si vino de tool calls reales
      // (conversaciones simples sin tools no valen la repetición cacheada).
      if (finalReply && loopResult.toolCallsUsed.length > 0) {
        this.toolCache.setCachedResponse(userId, message, finalReply, loopResult.toolCallsUsed);
        console.info(`[AgentService] Cached stream response for user ${userId}`);
      }

      this.logRequest({
        requestId,
        startedAt,
        userId,
        sessionId: resolvedSessionId,
        provider: usedProvider,
        model: usedModel,
        iterations,
        toolCalls: loopResult.toolCallsUsed,
        mode: 'full',
      });

      yield {
        type: 'done',
        reply: finalReply,
        provider: loopResult.provider,
        ...(loopResult.model && { model: loopResult.model }),
        toolCallsUsed: loopResult.toolCallsUsed,
        mode: 'full',
      };
    } catch (error) {
      // HU-05 + auditoría: sin proveedores (todos fallaron o no hay ninguno
      // registrado) → degradación a modo básico (DB + plantilla).
      if (error instanceof AllProvidersFailedError || error instanceof NoProvidersAvailableError) {
        // Sin tokens del LLM: libera la reserva; con tokens parciales: registra.
        if (usageTokensIn === 0 && usageTokensOut === 0) {
          await this.quotaGuard.refundCall(userId);
        } else {
          await this.quotaGuard.recordUsage(userId, usageTokensIn, usageTokensOut);
        }
        try {
          const basicReply = await this.fallbacks.fallback(userId, message, resolvedSessionId, {
            requestId,
            startedAt,
            iterations,
            cause: error,
          });

          // Sin eventos previos: meta + token + done (stream completo básico).
          // Con stream ya empezado: solo se añade la respuesta básica.
          if (!eventsEmitted) {
            yield { type: 'meta', sessionId: resolvedSessionId, provider: 'fallback-db' };
          }
          yield { type: 'token', delta: basicReply };
          yield {
            type: 'done',
            reply: basicReply,
            provider: 'fallback-db',
            toolCallsUsed: [],
            mode: 'basic',
          };
          return;
        } catch (basicError) {
          // El modo básico también falló (p. ej. BD caída): continúa con el
          // manejo de error normal de abajo.
          console.error('Modo básico falló tras el fallo de proveedores:', basicError);
        }
      }

      this.logRequest({
        requestId,
        startedAt,
        userId,
        sessionId: resolvedSessionId,
        provider: usedProvider,
        model: usedModel,
        iterations,
        toolCalls: [],
        mode: 'full',
        error: error instanceof Error ? error.message : String(error),
      });

      // Sin eventos previos: se propaga y la ruta responde JSON (503/500).
      if (!eventsEmitted) {
        throw error;
      }
      // Con stream empezado: se notifica por SSE para que el cliente lo renderice.
      const messageForUser =
        error instanceof AllProvidersFailedError || error instanceof NoProvidersAvailableError
          ? 'No hay proveedores de IA disponibles en este momento.'
          : 'El agente no pudo completar la respuesta. Inténtalo de nuevo.';
      yield { type: 'error', message: messageForUser };
    } finally {
      // Si el generador externo se cierra antes (cliente desconectado), cierra
      // también el loop interno para ejecutar su finally: limpia el deadline
      // del loop y el listener de la señal externa. El valor de return() se
      // descarta (el resultado del loop ya no se consume en este camino).
      if (!loopFinished) {
        loopFinished = true;
        void loopIterator
          .return({ reply: '', provider: 'none', toolCallsUsed: [] })
          .catch(() => {
            // El cierre best-effort nunca rompe la ruta.
          });
      }
    }
  }

  // ── Paso posterior determinista de mejora de descripción (AC HU-04) ───────

  // Normaliza el mensaje igual que el fast-path/basicMode: minúsculas, sin
  // acentos, sin puntuación, espacios colapsados.
  private normalizeMessage(message: string): string {
    return message
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[¿?¡!.,;:()"'`—–]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  // Intención de mejora de descripción (sobre texto normalizado, sin acentos).
  private static readonly IMPROVE_INTENT_RE = /\bmejora\w*\b.*\bdescripcio\w*\b/;

  // Entidad objetivo: "descripción del proyecto X" / "descripción de la tarea Y".
  private static readonly IMPROVE_ENTITY_RE =
    /\bdescripcio\w*\s+(?:del|de la|de)\s+(proyecto|tarea)\s+(.+)$/;

  // AC HU-04 (auditoría): improve_description ya NO es un tool call del modelo.
  // Cuando el usuario pide "mejora la descripción de X", DESPUÉS de obtener la
  // respuesta final del modelo se detecta la intención, se resuelve la entidad
  // por nombre y se llama DescriptionImprover.improve() directamente. La
  // propuesta se agrega a la respuesta final (con el ID de la entidad si se
  // resolvió, para que el follow-up "sí, aplícala" ejecute update_project /
  // update_task). No consume iteraciones del loop; si algo falla, se devuelve
  // la respuesta del modelo sin la propuesta (nunca rompe la petición).
  private async maybeImproveDescriptionPostStep(
    userId: string,
    message: string,
    finalReply: string
  ): Promise<string> {
    const normalized = this.normalizeMessage(message);
    if (!normalized || !AgentService.IMPROVE_INTENT_RE.test(normalized)) {
      return finalReply;
    }

    const match = normalized.match(AgentService.IMPROVE_ENTITY_RE);
    if (!match) {
      return finalReply;
    }

    const entityType: 'project' | 'task' = match[1] === 'proyecto' ? 'project' : 'task';
    const entityLabel = entityType === 'project' ? 'proyecto' : 'tarea';
    // Recorta muletillas finales del nombre ("... por favor", "... gracias").
    const name = match[2]
      .replace(/\b(por favor|gracias|plis|ya mismo|dale)\b.*$/, '')
      .trim();
    if (!name) {
      return finalReply;
    }

    // Resolución de la entidad (best effort): da el ID y la descripción actual.
    let entityId: string | undefined;
    let currentDescription: string | undefined;
    try {
      if (entityType === 'project') {
        const projects = (await this.toolExecutor.execute('list_projects', {}, userId)) as Array<{
          id?: string;
          name?: string;
          description?: string;
        }>;
        const found = Array.isArray(projects)
          ? projects.find((p) => p.name?.toLowerCase() === name.toLowerCase())
          : undefined;
        if (found) {
          entityId = found.id;
          currentDescription = found.description ?? undefined;
        }
      } else {
        const tasks = (await this.toolExecutor.execute('list_tasks', {}, userId)) as Array<{
          id?: string;
          title?: string;
          description?: string;
        }>;
        const found = Array.isArray(tasks)
          ? tasks.find((t) => t.title?.toLowerCase() === name.toLowerCase())
          : undefined;
        if (found) {
          entityId = found.id;
          currentDescription = found.description ?? undefined;
        }
      }
    } catch (error) {
      // Sin resolución igual se puede mejorar: solo se pierde el ID del follow-up.
      console.error('Post-step de mejora: no se pudo resolver la entidad:', error);
    }

    try {
      const improved = await this.descriptionImprover.improve(entityType, name, currentDescription);
      if (!improved) {
        return finalReply;
      }
      return `${finalReply}\n\nMejoré la descripción del ${entityLabel} "${name}"${
        entityId ? ` (id: ${entityId})` : ''
      }:\n\n${improved}\n\n¿Quieres que la aplique?`;
    } catch (error) {
      console.error('Error en el paso posterior de mejora de descripción:', error);
      return finalReply;
    }
  }

  // ── Health check (diagnóstico sin ejecutar peticiones reales) ─────────────

  // Health status of the agent: providers available/in cooldown/with open
  // circuit, the user's quota (user + global) and the last logged error.
  // Used by the GET /api/agent/health endpoint; it NEVER calls the LLM and
  // does not modify any data.
  async getHealthStatus(userId: string): Promise<{
    providers: {
      available: string[];
      inCooldown: string[];
      circuitOpen: string[];
      total: number;
      failureCounts: Record<string, number>;
    };
    quota: {
      used: number;
      limit: number;
      remaining: number;
      globalUsed: number;
      globalLimit: number;
      globalRemaining: number;
    };
    lastError: {
      message: string;
      timestamp: string;
    } | null;
  }> {
    // Provider cooldown + circuit breaker state (read-only, in-memory).
    const providerState = this.router.getProvidersWithCooldown();
    // A provider can be both in cooldown and with an open circuit: use a Set
    // so it is not double-counted in the total.
    const allProviders = new Set([
      ...providerState.available,
      ...providerState.inCooldown,
      ...providerState.circuitOpen,
    ]);

    // Quota of the requesting user (read-only, no counters incremented).
    const quotaStatus = await this.quotaGuard.getUserQuotaStatus(userId);

    // Last error recorded in the JSONL log (best effort).
    const lastError = await this.getLastAgentError();

    return {
      providers: {
        available: providerState.available,
        inCooldown: providerState.inCooldown,
        circuitOpen: providerState.circuitOpen,
        total: allProviders.size,
        failureCounts: providerState.failureCounts,
      },
      quota: quotaStatus,
      lastError,
    };
  }

  // Reads the most recent entry with an "error" field from logs/agent.jsonl.
  // Best effort: any failure (missing file, permissions, malformed lines)
  // returns null instead of throwing.
  private async getLastAgentError(): Promise<{ message: string; timestamp: string } | null> {
    try {
      const fs = await import('fs/promises');
      const path = await import('path');
      const logPath = path.join(process.cwd(), 'logs', 'agent.jsonl');

      const content = await fs.readFile(logPath, 'utf-8');
      const lines = content.trim().split('\n').filter((line) => line.trim().length > 0);

      // Scan backwards for the last entry that carries an "error" field.
      for (let i = lines.length - 1; i >= 0; i--) {
        try {
          const entry = JSON.parse(lines[i]) as { error?: unknown; timestamp?: unknown };
          if (entry.error) {
            return {
              message: this.sanitizeErrorMessage(String(entry.error)),
              timestamp: String(entry.timestamp ?? ''),
            };
          }
        } catch {
          // Malformed line: keep scanning.
        }
      }

      return null;
    } catch {
      // Log file not readable (missing, permissions, ...): no error info.
      return null;
    }
  }

  // Sanitizes error messages to prevent leaking secrets (API keys, tokens, paths).
  // Maps known error patterns to generic messages and truncates long messages.
  private sanitizeErrorMessage(message: string): string {
    // Map known error patterns to generic, safe messages
    const knownPatterns: Array<{ pattern: RegExp; replacement: string }> = [
      { pattern: /quota_exceeded/i, replacement: 'Daily quota exceeded. Try again tomorrow.' },
      { pattern: /Todos los proveedores.*fallaron/i, replacement: 'All AI providers failed. Please try again later.' },
      { pattern: /All providers failed/i, replacement: 'All AI providers failed. Please try again later.' },
      { pattern: /No hay proveedores.*disponibles/i, replacement: 'No AI providers available at this time.' },
      { pattern: /No providers available/i, replacement: 'No AI providers available at this time.' },
      { pattern: /timeout/i, replacement: 'Request timed out. Please try again.' },
      { pattern: /rate.?limit/i, replacement: 'Rate limit exceeded. Please wait before trying again.' },
    ];

    for (const { pattern, replacement } of knownPatterns) {
      if (pattern.test(message)) {
        return replacement;
      }
    }

    // Remove potential secrets (API keys, tokens, Bearer tokens)
    let sanitized = message
      .replace(/sk-[a-zA-Z0-9]{20,}/g, '[REDACTED]') // OpenAI-style keys
      .replace(/Bearer\s+[a-zA-Z0-9._-]+/gi, 'Bearer [REDACTED]') // Bearer tokens
      .replace(/AIza[a-zA-Z0-9_-]{35}/g, '[REDACTED]') // Google API keys
      .replace(/xai-[a-zA-Z0-9]{20,}/g, '[REDACTED]') // xAI keys
      .replace(/gsk_[a-zA-Z0-9]{20,}/g, '[REDACTED]'); // Groq keys

    // Truncate very long messages (prevent info leakage via verbose errors)
    if (sanitized.length > 200) {
      sanitized = sanitized.substring(0, 197) + '...';
    }

    return sanitized;
  }

  // ── Ejecución de tool calls con reglas especiales ─────────────────────────

  // Ejecuta una tool call individual. Regla especial (HU-04): create_project
  // mejora la descripción vaga ANTES de crear (si AGENT_AUTO_IMPROVE).
  // improve_description ya NO existe como tool: la mejora por petición del
  // usuario vive en maybeImproveDescriptionPostStep (paso posterior, no tool).
  private async executeToolCall(toolCall: ToolCall, userId: string): Promise<unknown> {
    if (toolCall.name === 'create_project' && AUTO_IMPROVE) {
      await this.maybeImproveProjectDescription(toolCall.arguments);
    }
    return await this.toolExecutor.execute(toolCall.name, toolCall.arguments, userId);
  }

  // Mejora la descripción de un create_project si es vaga o no existe.
  // Si falla la mejora, continúa con la descripción original o vacía.
  private async maybeImproveProjectDescription(args: Record<string, any>): Promise<void> {
    const desc = args.description;
    if (desc && desc.trim().length >= MIN_DESCRIPTION_LENGTH) {
      return; // La descripción ya es detallada, se usa tal cual
    }

    try {
      const improved = await this.descriptionImprover.improve('project', args.name, desc);
      args.description = improved;
    } catch (error) {
      console.error('Error mejorando descripción:', error);
    }
  }
}
