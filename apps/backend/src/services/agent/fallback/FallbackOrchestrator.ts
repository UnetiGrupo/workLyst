// FallbackOrchestrator (refactor de auditoría, spec 002): concentra la lógica
// de degradación a modo básico (HU-05) fuera del orquestador AgentService.
//
// Se activa cuando:
// - La cuota diaria (usuario o global) está agotada y el fast-path no aplica.
// - Todos los proveedores de IA fallan (AllProvidersFailedError).
// - No hay NINGÚN proveedor registrado (NoProvidersAvailableError, auditoría).
//
// Comportamiento: genera la respuesta degradada SIN LLM (generateBasicReply),
// la persiste en el historial y loggea con mode: 'basic'. NUNCA incrementa el
// contador de agent_usage. Devuelve el texto para que el llamador (AgentService)
// lo envuelva en su contrato (AgentChatResult o eventos SSE).

import { generateBasicReply } from '../basicMode';
import { AgentLogger } from '../logging/AgentLogger';
import type { ToolExecutor } from '../tools/ToolExecutor';

// Contexto del request para el log (idem AgentService).
export interface FallbackContext {
  requestId: string;
  startedAt: number;
  iterations: number;
  cause?: unknown;
}

export class FallbackOrchestrator {
  private readonly toolExecutor: Pick<ToolExecutor, 'execute'>;
  private readonly logger: AgentLogger;
  private readonly persistExchange: (sessionId: string, message: string, reply: string) => Promise<void>;

  constructor(deps: {
    toolExecutor: Pick<ToolExecutor, 'execute'>;
    logger: AgentLogger;
    persistExchange: (sessionId: string, message: string, reply: string) => Promise<void>;
  }) {
    this.toolExecutor = deps.toolExecutor;
    this.logger = deps.logger;
    this.persistExchange = deps.persistExchange;
  }

  // Genera la respuesta de modo básico, la persiste y loggea. Devuelve el texto.
  // Un fallo del propio modo básico (p. ej. BD caída) se propaga al llamador,
  // que decide el manejo de error final.
  async fallback(
    userId: string,
    message: string,
    sessionId: string,
    context: FallbackContext
  ): Promise<string> {
    const reply = await generateBasicReply(userId, message, { toolExecutor: this.toolExecutor });

    await this.persistExchange(sessionId, message, reply);

    this.logger.log({
      timestamp: new Date().toISOString(),
      requestId: context.requestId,
      userIdHash: AgentLogger.hashUserId(userId),
      sessionId,
      provider: 'fallback-db',
      iterations: context.iterations,
      toolCalls: [],
      latencyMs: Date.now() - context.startedAt,
      mode: 'basic',
      ...(context.cause !== undefined && {
        error: context.cause instanceof Error ? context.cause.message : String(context.cause),
      }),
    });

    return reply;
  }
}
