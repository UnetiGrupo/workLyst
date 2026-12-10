// AgentLoop (refactor de auditoría, spec 002): loop de tool calls del agente,
// compartido por processMessage (no streaming) y streamProcessMessage (SSE).
//
// Reglas de diseño:
// - run(): loop clásico con router.chat(). Ante AllProvidersFailedError a
//   mitad del loop (p. ej. tras ejecutar tools), REINICIA desde el último
//   mensaje de usuario con los proveedores que fallaron marcados como
//   excluidos (RouterChatOptions.exclude), máximo MAX_RESTARTS veces (AC HU-01).
// - runStream(): la primera iteración usa router.chatStream() y las siguientes
//   router.chat() (no todos los proveedores soportan streaming con tools).
//   DIFERENCIA DOCUMENTADA con run() (AC HU-01): en streaming NO hay reinicio
//   del loop; si el proveedor falla tras haber emitido contenido, el error
//   sube y AgentService emite el evento `error` (el contenido parcial ya
//   llegó al cliente y un reinicio duplicaría la respuesta).
// - El deadline global (AGENT_TIMEOUT_MS) y la señal externa de cancelación
//   viven aquí: cualquier llamada al LLM en curso se aborta al expirar.
// - Los eventos de progreso de tools (start/end) solo se emiten en streaming.

import {
  AllProvidersFailedError,
  ModelRouter,
} from '../providers/ModelRouter';
import { Message, ToolCall } from '../providers/types';
import { agentTools } from '../tools/definitions';

// Límite de iteraciones del loop de tool calls (configurable vía
// AGENT_MAX_ITERATIONS; el usuario acordó mantener el default en 5).
const MAX_ITERATIONS = Number(process.env.AGENT_MAX_ITERATIONS || 5);

// Tiempo máximo total de la petición en ms (configurable vía AGENT_TIMEOUT_MS; default 2min para operaciones complejas)
const TIMEOUT_MS = Number(process.env.AGENT_TIMEOUT_MS || 120000);

// Máximo de reinicios del loop cuando el proveedor falla a mitad de las tool
// calls (solo en el camino NO streaming; ver comentario de clase).
const MAX_RESTARTS = 2;

// Respuesta por defecto cuando el modelo no produce texto.
const NO_REPLY_FALLBACK = 'No pude generar una respuesta. Inténtalo de nuevo.';

// Mensaje cuando se agotan las iteraciones o el tiempo sin respuesta final.
const EXHAUSTED_REPLY =
  'He alcanzado el límite de operaciones para esta petición. ¿Puedo ayudarte con algo más?';

// Resultado del loop: respuesta final + proveedor/modelo usados + tools ejecutadas.
export interface LoopResult {
  reply: string;
  provider: string;
  model?: string;
  toolCallsUsed: string[];
}

// Eventos de progreso que runStream() emite hacia AgentService (que los
// traduce a AgentStreamEvent del contrato SSE).
export type LoopStreamEvent =
  // El router seleccionó proveedor (siempre antes del primer token/tool).
  | { type: 'selected'; provider: string; model?: string }
  | { type: 'token'; delta: string }
  | { type: 'tool'; name: string; status: 'start' | 'end'; args?: Record<string, unknown> };

// Opciones compartidas de una ejecución del loop.
export interface LoopRunOptions {
  userId: string;
  // Mensajes iniciales (construidos por SessionManager.buildInitialMessages).
  messages: Message[];
  // Contador de iteraciones para el log del AgentService (callback por turno).
  onIteration?: () => void;
  // Informa del proveedor/modelo realmente usado (para logs y meta).
  onProviderUsed?: (provider: string, model?: string) => void;
  // Acumula el consumo de tokens de TODAS las llamadas del loop (HU-05).
  onUsage?: (usage: { tokensIn?: number; tokensOut?: number }) => void;
  // Señal externa de cancelación (solo streaming: cierre del cliente SSE).
  signal?: AbortSignal;
}

// Dependencias inyectables del loop.
export interface AgentLoopDeps {
  router: ModelRouter;
  // Ejecuta una tool call aplicando las reglas especiales (create_project con
  // mejora automática de descripción). La inyecta AgentService.
  executeToolCall: (toolCall: ToolCall, userId: string) => Promise<unknown>;
  maxIterations?: number;
  timeoutMs?: number;
  maxRestarts?: number;
}

export class AgentLoop {
  private readonly router: ModelRouter;
  private readonly executeToolCall: (toolCall: ToolCall, userId: string) => Promise<unknown>;
  private readonly maxIterations: number;
  private readonly timeoutMs: number;
  private readonly maxRestarts: number;

  constructor(deps: AgentLoopDeps) {
    this.router = deps.router;
    this.executeToolCall = deps.executeToolCall;
    this.maxIterations = deps.maxIterations ?? MAX_ITERATIONS;
    this.timeoutMs = deps.timeoutMs ?? TIMEOUT_MS;
    this.maxRestarts = deps.maxRestarts ?? MAX_RESTARTS;
  }

  // Detectar operaciones complejas (múltiples tool calls de escritura) para ajustar timeout.
  // Si el mensaje del usuario contiene verbos de acción múltiples o el sistema promete múltiples acciones,
  // aumentamos el timeout para evitar fallos prematuras.
  private isComplexOperation(messages: Message[]): boolean {
    // Buscar el último mensaje de usuario
    const lastUserMessage = messages.filter((m) => m.role === 'user').pop();
    if (!lastUserMessage) return false;

    const content = (lastUserMessage.content ?? '').toLowerCase();

    // Patrones que indican operaciones complejas (múltiples acciones)
    const complexPatterns = [
      /\b(crear?|crea|creando)\b.*\b(y|además|también|y también)\b.*\b(crear?|crea|asignar?|agregar?)/i,
      /\b(crear?|crea)\b.*\b(proyecto|tarea)\b.*\b(y|además)\b.*\b(asignar?|agregar?|crear?)/i,
      /\b(varios|múltiples|muchos)\b.*\b(tareas|proyectos|miembros)\b/i,
    ];

    return complexPatterns.some((pattern) => pattern.test(content));
  }

  // ── Camino NO streaming (processMessage) ──────────────────────────────────

  // Loop clásico: chat() por iteración, con deadline propio (AbortController +
  // AGENT_TIMEOUT_MS) y reinicio ante AllProvidersFailedError a mitad del loop.
  async run(options: LoopRunOptions): Promise<LoopResult> {
    const { userId, messages } = options;
    const toolCallsUsed: string[] = [];
    // Reutiliza el proveedor elegido en iteraciones previas de la misma petición
    let preferredProvider: string | undefined;
    let restarts = 0;
    // Proveedores excluidos de los reinicios (acumulan los intentos fallidos).
    let excludedProviders: string[] = [];

    // Deadline global de la petición: AbortController que corta cualquier LLM en curso.
    // Calcular timeout adaptativo: 180s para operaciones complejas, 120s para simples
    const effectiveTimeout = this.isComplexOperation(messages)
      ? Math.max(this.timeoutMs, 180000) // 3min para complejas
      : this.timeoutMs;

    const controller = new AbortController();
    const deadlineTimer = setTimeout(() => controller.abort(), effectiveTimeout);
    (deadlineTimer as { unref?: () => void }).unref?.();

    // Loggear timeout usado
    console.info(`[AgentLoop] Using timeout: ${effectiveTimeout}ms for request`);

    try {
      let iteration = 0;
      while (iteration < this.maxIterations) {
        if (controller.signal.aborted) {
          break; // Se agotó el tiempo total de la petición (AGENT_TIMEOUT_MS)
        }
        options.onIteration?.();
        iteration += 1;

        try {
          const { response, provider, model } = await this.router.chat(
            messages,
            agentTools,
            controller.signal,
            options.onUsage,
            { preferred: preferredProvider, exclude: excludedProviders }
          );
          // Éxito: la petición avanza; la lista de exclusiones se reinicia para
          // un fallo posterior a mitad del loop.
          excludedProviders = [];
          preferredProvider = provider.name;
          options.onProviderUsed?.(provider.name, model);

          if (!response.toolCalls || response.toolCalls.length === 0) {
            return {
              reply: response.content ?? NO_REPLY_FALLBACK,
              provider: provider.name,
              ...(model && { model }),
              toolCallsUsed,
            };
          }

          // Mantiene el mensaje del modelo (con sus tool calls) en el historial
          messages.push({
            role: 'assistant',
            content: response.content,
            toolCalls: response.toolCalls,
          });

          await this.runToolCalls(messages, response.toolCalls, userId, toolCallsUsed);
        } catch (error) {
          // Deadline global agotado: se corta el loop y se devuelve lo que se tenga.
          if (controller.signal.aborted) {
            break;
          }
          // AC HU-01 (auditoría): fallo del LLM a mitad del loop → reinicio
          // desde el último mensaje de usuario (se descartan tool calls
          // parciales) con los proveedores ya fallados EXCLUIDOS, máximo
          // MAX_RESTARTS veces. La exclusión es ACUMULATIVA: si el reinicio
          // vuelve a fallar con otros proveedores, ambos quedan excluidos.
          if (error instanceof AllProvidersFailedError && restarts < this.maxRestarts) {
            restarts += 1;
            this.truncateToLastUserMessage(messages);
            preferredProvider = undefined;
            excludedProviders = [...new Set([...excludedProviders, ...error.attempted])];
            continue;
          }
          throw error;
        }
      }
    } finally {
      clearTimeout(deadlineTimer);
    }

    // Se alcanzó el límite de iteraciones o de tiempo sin respuesta final del modelo
    return {
      reply: EXHAUSTED_REPLY,
      provider: preferredProvider ?? 'none',
      toolCallsUsed,
    };
  }

  // ── Camino streaming (streamProcessMessage) ───────────────────────────────

  // Loop en streaming: primera iteración con chatStream() (eventos token/tool
  // en vivo) y siguientes con chat(). Devuelve el LoopResult final como valor
  // `return` del generador (AgentService lo lee con iteración manual).
  //
  // SIN REINICIO (diferencia documentada con run(), AC HU-01): si todos los
  // proveedores fallan tras haberse emitido contenido, el error se propaga y
  // AgentService emite el evento `error` del stream; si aún no se emitió
  // NADA, AgentService degrada a modo básico. En ningún caso se reinicia el
  // loop: el cliente ya recibió parte de la respuesta.
  async *runStream(options: LoopRunOptions): AsyncGenerator<LoopStreamEvent, LoopResult> {
    const { userId, messages } = options;
    const toolCallsUsed: string[] = [];
    let preferredProvider: string | undefined;
    let usedProvider = 'none';
    let usedModel: string | undefined;

    // Deadline global + cancelación externa (cierre del cliente SSE): la
    // señal externa aborta el controller combinado; aquí vive su listener.
    // Calcular timeout adaptativo: 180s para operaciones complejas
    const effectiveTimeout = this.isComplexOperation(messages)
      ? Math.max(this.timeoutMs, 180000)
      : this.timeoutMs;

    const controller = new AbortController();
    const onOuterAbort = (): void => controller.abort();
    options.signal?.addEventListener('abort', onOuterAbort, { once: true });
    const deadlineTimer = setTimeout(() => controller.abort(), effectiveTimeout);
    (deadlineTimer as { unref?: () => void }).unref?.();

    console.info(`[AgentLoop] Using stream timeout: ${effectiveTimeout}ms for request`);

    try {
      let reply: string | null = null;
      let iteration = 0;

      while (iteration < this.maxIterations && reply === null) {
        if (controller.signal.aborted) {
          break; // Se agotó el tiempo total de la petición (AGENT_TIMEOUT_MS)
        }
        options.onIteration?.();
        iteration += 1;

        try {
          if (iteration === 1) {
            // Primera iteración con streaming. Si el stream trae tool calls, el
            // resto del loop pasa a chat() sin streaming (sawToolCalls).
            let sawToolCalls = false;
            let streamedText = '';
            // El evento 'selected' se emite UNA sola vez, antes del primer
            // token/tool: el router garantiza que onSelected dispara antes.
            let selectedEmitted = false;
            const emitSelected = function* (): Generator<LoopStreamEvent> {
              if (selectedEmitted || usedProvider === 'none') return;
              selectedEmitted = true;
              yield { type: 'selected', provider: usedProvider, ...(usedModel && { model: usedModel }) };
            };

            const selectedStream = this.router.chatStream(
              messages,
              agentTools,
              controller.signal,
              options.onUsage,
              { preferred: preferredProvider },
              (provider, model) => {
                usedProvider = provider.name;
                if (model) usedModel = model;
                preferredProvider = provider.name;
                options.onProviderUsed?.(provider.name, model);
                // Siempre antes del primer token/tool: AgentService lo
                // traduce al evento meta del contrato SSE.
              }
            );

            for await (const event of selectedStream) {
              if (event.type === 'token') {
                yield* emitSelected();
                streamedText += event.delta;
                yield { type: 'token', delta: event.delta };
              } else if (event.type === 'tool_calls') {
                yield* emitSelected();
                sawToolCalls = true;
                messages.push({
                  role: 'assistant',
                  content: null,
                  toolCalls: event.calls,
                });
                yield* this.runStreamToolCalls(event.calls, userId, messages, toolCallsUsed);
              }
              // 'done' del stream: si hubo tool calls se continúa el loop; si no,
              // los tokens ya emitidos son la respuesta final.
            }

            if (!sawToolCalls) {
              reply = streamedText.length > 0 ? streamedText : NO_REPLY_FALLBACK;
            }
          } else {
            // Iteraciones posteriores (tras tool calls): chat() sin streaming.
            const { response, provider, model } = await this.router.chat(
              messages,
              agentTools,
              controller.signal,
              options.onUsage,
              { preferred: preferredProvider }
            );
            usedProvider = provider.name;
            if (model) usedModel = model;
            preferredProvider = provider.name;
            options.onProviderUsed?.(provider.name, model);

            if (!response.toolCalls || response.toolCalls.length === 0) {
              const text = response.content ?? NO_REPLY_FALLBACK;
              yield { type: 'token', delta: text };
              reply = text;
              break;
            }

            if (response.content) {
              yield { type: 'token', delta: response.content };
            }
            messages.push({
              role: 'assistant',
              content: response.content,
              toolCalls: response.toolCalls,
            });
            yield* this.runStreamToolCalls(response.toolCalls, userId, messages, toolCallsUsed);
          }
        } catch (error) {
          // Deadline global agotado: se corta el loop y se emite lo que se tenga.
          if (controller.signal.aborted) {
            break;
          }
          throw error;
        }
      }

      // Se agotó el límite de iteraciones o de tiempo sin respuesta final del modelo
      return {
        reply: reply ?? EXHAUSTED_REPLY,
        provider: usedProvider,
        ...(usedModel && { model: usedModel }),
        toolCallsUsed,
      };
    } finally {
      clearTimeout(deadlineTimer);
      options.signal?.removeEventListener('abort', onOuterAbort);
    }
  }

  // ── Helpers compartidos por ambos caminos (AC HU-01, sin duplicación) ─────

  // Agrupa tool calls por nombre de tool (create_task, create_project, ...).
  // Usada para detectar lotes de la MISMA tool que pueden ejecutarse en
  // paralelo. El Map preserva el orden de primera aparición de cada tool.
  private groupToolCallsByType(toolCalls: ToolCall[]): Map<string, ToolCall[]> {
    const groups = new Map<string, ToolCall[]>();
    for (const toolCall of toolCalls) {
      const group = groups.get(toolCall.name);
      if (group) {
        group.push(toolCall);
      } else {
        groups.set(toolCall.name, [toolCall]);
      }
    }
    return groups;
  }

  // Ejecuta una lista de tool calls y añade los mensajes tool correspondientes
  // (resultado o error serializado) al historial. Los lotes de 2+ tool calls
  // del MISMO tipo se ejecutan en paralelo (Promise.all); los solitarios van
  // en secuencia como antes. Los mensajes tool se agregan al historial en el
  // orden original de las tool calls del grupo, aunque la ejecución sea
  // paralela. Usada por el camino NO streaming; el camino streaming usa
  // runStreamToolCalls (misma política de paralelismo + eventos start/end).
  private async runToolCalls(
    messages: Message[],
    toolCalls: ToolCall[],
    userId: string,
    toolCallsUsed: string[]
  ): Promise<void> {
    const groups = this.groupToolCallsByType(toolCalls);

    for (const [toolName, group] of groups) {
      if (group.length === 1) {
        // Tool call solitaria: ejecución secuencial (comportamiento previo).
        const toolMessage = await this.executeToolCallToMessage(
          group[0],
          userId,
          toolCallsUsed
        );
        messages.push(toolMessage);
        continue;
      }

      // Lote de la misma tool: todas en paralelo. executeToolCallToMessage
      // captura sus propios errores (mensaje tool con `error: ...`), así que
      // Promise.all nunca rechaza y un fallo no cancela a las demás.
      console.info(`[AgentLoop] Executing ${group.length} ${toolName} calls in parallel`);
      const toolMessages = await Promise.all(
        group.map((toolCall) => this.executeToolCallToMessage(toolCall, userId, toolCallsUsed))
      );
      // Orden de historial preservado: se agregan en el orden original.
      messages.push(...toolMessages);
    }
  }

  // Ejecuta UNA tool call y añade su mensaje tool (resultado o error
  // serializado). Envoltorio del camino streaming para tool calls solitarias.
  private async executeToolSafely(
    toolCall: ToolCall,
    userId: string,
    messages: Message[],
    toolCallsUsed: string[]
  ): Promise<void> {
    const toolMessage = await this.executeToolCallToMessage(toolCall, userId, toolCallsUsed);
    messages.push(toolMessage);
  }

  // Camino streaming: ejecuta tool calls con eventos de progreso start/end
  // alrededor de cada una, aplicando la MISMA política de paralelismo que
  // runToolCalls (lotes de 2+ tool calls del mismo tipo en paralelo,
  // solitarias en secuencia). En paralelo se emiten todos los `start` antes
  // del lote y todos los `end` después; cada tool call emite sus propios
  // eventos, compatibles con el contrato SSE.
  private async *runStreamToolCalls(
    toolCalls: ToolCall[],
    userId: string,
    messages: Message[],
    toolCallsUsed: string[]
  ): AsyncGenerator<LoopStreamEvent, void, unknown> {
    const groups = this.groupToolCallsByType(toolCalls);

    for (const [toolName, group] of groups) {
      if (group.length === 1) {
        // Tool call solitaria: secuencia start → ejecutar → end (como antes).
        const [toolCall] = group;
        yield { type: 'tool', name: toolCall.name, status: 'start', args: toolCall.arguments };
        await this.executeToolSafely(toolCall, userId, messages, toolCallsUsed);
        yield { type: 'tool', name: toolCall.name, status: 'end' };
        continue;
      }

      // Lote de la misma tool: start de cada una, ejecución en paralelo,
      // end de cada una. Los errores se capturan por tool call en
      // executeToolCallToMessage, así que el lote completo siempre resuelve.
      console.info(`[AgentLoop] Executing ${group.length} ${toolName} calls in parallel`);
      for (const toolCall of group) {
        yield { type: 'tool', name: toolCall.name, status: 'start', args: toolCall.arguments };
      }
      const toolMessages = await Promise.all(
        group.map((toolCall) => this.executeToolCallToMessage(toolCall, userId, toolCallsUsed))
      );
      // Orden de historial preservado: se agregan en el orden original.
      messages.push(...toolMessages);
      for (const toolCall of group) {
        yield { type: 'tool', name: toolCall.name, status: 'end' };
      }
    }
  }

  // Ejecuta UNA tool call y RETORNA su mensaje tool (resultado o error
  // serializado) sin tocar el historial: la inserción en `messages` queda a
  // cargo del llamador, necesario para preservar el orden cuando el lote se
  // ejecuta en paralelo. Único punto de ejecución de tools del loop: elimina
  // la duplicación previa entre runToolCalls y executeToolCallForStream.
  private async executeToolCallToMessage(
    toolCall: ToolCall,
    userId: string,
    toolCallsUsed: string[]
  ): Promise<Message> {
    toolCallsUsed.push(toolCall.name);

    try {
      const result = await this.executeToolCall(toolCall, userId);
      return {
        role: 'tool',
        toolCallId: toolCall.id,
        name: toolCall.name,
        content: JSON.stringify(result),
      };
    } catch (error) {
      // Error aislado por tool call: se convierte en mensaje tool con
      // `error: ...` y las demás tool calls del lote continúan.
      return {
        role: 'tool',
        toolCallId: toolCall.id,
        name: toolCall.name,
        content: JSON.stringify({
          error: error instanceof Error ? error.message : String(error),
        }),
      };
    }
  }

  // Elimina los mensajes posteriores al último mensaje de usuario (tool calls
  // parciales de un intento fallido que se reinicia).
  private truncateToLastUserMessage(messages: Message[]): void {
    for (let i = messages.length - 1; i >= 0; i--) {
      if (messages[i].role === 'user') {
        messages.length = i + 1;
        return;
      }
    }
  }
}
