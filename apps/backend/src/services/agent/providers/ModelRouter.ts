import { LLMProvider, Message, ToolDefinition, LLMResponse, ChatOptions, TokenUsage, StreamEvent } from './types';
import { GoogleProvider } from './GoogleProvider';
import { GroqProvider } from './GroqProvider';
import { OpenRouterProvider } from './OpenRouterProvider';
import { classifyProviderError, isAbortError } from './providerErrors';

// Callback opcional para registrar el consumo de tokens de cada llamada exitosa.
export type UsageCallback = (usage: TokenUsage) => void;

// Extrae el HTTP status de un error vía duck-typing (mismo criterio que
// providerErrors: openai expone `status`, @google/genai expone `code`).
// Solo para logging diagnóstico; la clasificación oficial vive en classifyProviderError.
function readErrorStatusCode(error: unknown): number | undefined {
  const meta = error as { status?: unknown; code?: unknown };
  if (typeof meta?.status === 'number') return meta.status;
  if (typeof meta?.code === 'number') return meta.code;
  return undefined;
}

// Callback que informa del proveedor/modelo realmente seleccionado en un stream.
// Se dispara justo antes del primer evento emitido (nunca después).
export type StreamSelectedCallback = (provider: LLMProvider, model: string) => void;

// Resultado de una llamada al router: incluye el proveedor y modelo realmente usados.
export interface RouterChatResult {
  response: LLMResponse;
  provider: LLMProvider;
  model: string;
}

// Opciones adicionales por llamada (uso interno del AgentService).
export interface RouterChatOptions {
  // Proveedor a intentar primero (para continuar la misma petición con el mismo modelo).
  preferred?: string;
  // Proveedores que no deben intentarse en esta llamada.
  exclude?: string[];
}

// Error agregado cuando ningún proveedor pudo responder.
// El mensaje se mantiene compatible con agentRoutes (lo traduce a 503).
export class AllProvidersFailedError extends Error {
  readonly attempted: string[];

  constructor(attempted: string[]) {
    super('Todos los proveedores de IA fallaron');
    this.name = 'AllProvidersFailedError';
    this.attempted = attempted;
  }
}

// Error específico cuando el router no tiene NINGÚN proveedor registrado
// (sin API keys configuradas). Distingue "no hay proveedores" de "todos
// fallaron": AgentService lo traduce a modo básico (degradación) en vez de
// propagar el error; el mensaje se mantiene compatible con agentRoutes (503).
export class NoProvidersAvailableError extends Error {
  constructor() {
    super('No hay proveedores de IA disponibles en este momento');
    this.name = 'NoProvidersAvailableError';
  }
}

// Selección de proveedor: primario fijo + fallbacks en orden solo ante error/timeout/429.
// También concentra el timeout por llamada (AbortController) y el cooldown por 429/5xx.
export class ModelRouter {
  private providers = new Map<string, LLMProvider>();
  private order: string[] = []; // [primario, ...fallbacks]
  private cooldowns = new Map<string, number>(); // nombre -> timestamp ms hasta el que está en cooldown
  private failureCounters = new Map<string, number>(); // nombre -> fallos consecutivos
  private circuitOpenUntil = new Map<string, number>(); // nombre -> timestamp hasta circuito abierto
  private requestTimeoutMs: number;
  private cooldownMs: number;

  constructor(options?: {
    // Inyección para tests/evals: mapa nombre -> provider.
    providers?: Record<string, LLMProvider>;
    primary?: string;
    fallbacks?: string[];
    requestTimeoutMs?: number;
    cooldownMs?: number;
  }) {
    this.requestTimeoutMs =
      options?.requestTimeoutMs ?? Number(process.env.AGENT_REQUEST_TIMEOUT_MS || 30000);
    this.cooldownMs = options?.cooldownMs ?? Number(process.env.AGENT_COOLDOWN_MS || 60000);

    if (options?.providers) {
      // Inyección directa (tests/evals): no se tocan variables de entorno de API keys.
      this.providers = new Map(Object.entries(options.providers));
    } else {
      // Registro por defecto: solo proveedores con API key configurada.
      const registered = (name: string, factory: () => LLMProvider): void => {
        try {
          const provider = factory();
          if (!this.providers.has(name)) this.providers.set(name, provider);
        } catch {
          // Sin API key o constructor fallido: el proveedor no queda registrado.
        }
      };

      registered('google', () => new GoogleProvider());
      registered('groq', () => new GroqProvider());
      registered('openrouter', () => new OpenRouterProvider());
    }

    const primary = options?.primary ?? (process.env.AGENT_PRIMARY || 'google');
    const fallbacks =
      options?.fallbacks ??
      (process.env.AGENT_FALLBACKS || 'groq,openrouter')
        .split(',')
        .map((name) => name.trim())
        .filter((name) => name.length > 0);

    // Orden de intento: [primario, ...fallbacks], sin duplicados ni strings vacíos.
    this.order = [primary, ...fallbacks].filter(
      (name, index, list) => name.length > 0 && list.indexOf(name) === index
    );

    // Identificadores sin proveedor registrado (nombre desconocido o API key ausente):
    // se ignoran con warning; la app no debe caerse por mala configuración.
    for (const name of this.order) {
      if (!this.providers.has(name)) {
        console.warn(
          `[ModelRouter] Proveedor "${name}" configurado en AGENT_PRIMARY/AGENT_FALLBACKS no está disponible (nombre desconocido o API key ausente); se ignora.`
        );
      }
    }
  }

  // Indica si hay al menos un proveedor registrado.
  hasProviders(): boolean {
    return this.providers.size > 0;
  }

  // Nombres registrados en el orden de intento (primario primero).
  getProviderNames(): string[] {
    return this.order.filter((name) => this.providers.has(name));
  }

  // Returns the names of providers that are available, in cooldown and with
  // an open circuit. Read-only: used by the agent health check to diagnose
  // provider issues without making any real LLM request.
  getProvidersWithCooldown(): {
    available: string[];
    inCooldown: string[];
    circuitOpen: string[];
    failureCounts: Record<string, number>;
  } {
    const now = Date.now();
    const allNames = this.getProviderNames();

    const available = allNames.filter((name) => !this.isInCooldown(name, now) && !this.isCircuitOpen(name));
    const inCooldown = allNames.filter((name) => this.isInCooldown(name, now));
    const circuitOpen = allNames.filter((name) => this.isCircuitOpen(name));

    // Convert the Map into a plain object for JSON serialization.
    const failureCounts: Record<string, number> = {};
    for (const [name, count] of this.failureCounters.entries()) {
      failureCounts[name] = count;
    }

    return { available, inCooldown, circuitOpen, failureCounts };
  }

  // Marca un proveedor en cooldown hasta el instante indicado (ms absolutos).
  setCooldownUntil(providerName: string, untilMs: number): void {
    this.cooldowns.set(providerName, untilMs);
  }

  // Ejecuta una llamada: primario primero, luego fallbacks en orden, una sola vez cada uno.
  // - Solo ante error/timeout/429 se pasa al siguiente fallback; en éxito no rota.
  // - Cada intento tiene su propio AbortController con AGENT_REQUEST_TIMEOUT_MS.
  // - 429/5xx pone al proveedor en cooldown (Retry-After si lo informa, o AGENT_COOLDOWN_MS).
  async chat(
    messages: Message[],
    tools?: ToolDefinition[],
    signal?: AbortSignal,
    onUsage?: UsageCallback,
    options?: RouterChatOptions
  ): Promise<RouterChatResult> {
    if (!this.hasProviders()) {
      throw new NoProvidersAvailableError();
    }

    const attempted: string[] = [];
    let lastError: unknown;
    const startTime = Date.now();

    for (const name of this.buildAttemptOrder(options)) {
      const provider = this.providers.get(name)!;
      attempted.push(name);

      try {
        const response = await this.callWithTimeout(provider, messages, tools, signal);

        if (response.finishReason === 'error') {
          throw new Error(`El proveedor ${name} no devolvió respuesta`);
        }

        if (response.usage && onUsage) {
          try {
            onUsage(response.usage);
          } catch {
            // El callback de usage nunca rompe la llamada.
          }
        }

        // Éxito: se limpia cualquier cooldown previo del proveedor y el
        // contador de fallos consecutivos (circuito cerrado de nuevo).
        this.cooldowns.delete(name);
        this.failureCounters.delete(name);
        const totalElapsed = Date.now() - startTime;
        console.info(`[ModelRouter] Provider "${name}" succeeded after ${totalElapsed}ms`);

        return { response, provider, model: provider.model ?? name };
      } catch (error) {
        lastError = error;

        // Incrementar contador de fallos consecutivos y abrir circuito si supera el umbral.
        const currentCount = (this.failureCounters.get(name) ?? 0) + 1;
        this.failureCounters.set(name, currentCount);
        this.openCircuitIfNecessary(name);
        console.warn(`[ModelRouter] Provider "${name}" failed (consecutive: ${currentCount})`);

        // Detailed failure logging for provider diagnostics.
        const errorType = classifyProviderError(error);
        const elapsedMs = Date.now() - startTime;
        console.warn(`[ModelRouter] Provider "${name}" failed after ${elapsedMs}ms:`, {
          errorType: errorType.rateLimited ? 'rate_limited' : errorType.serverError ? 'server_error' : 'other',
          statusCode: readErrorStatusCode(error),
          message: error instanceof Error ? error.message : String(error),
          isRetryAfter: errorType.retryAfterMs !== undefined,
        });

        // Cancelación externa (usuario/deadline global): no se prueban más fallbacks.
        if (signal?.aborted) {
          console.error(`[ModelRouter] Request cancelled by client/deadline`);
          throw error instanceof Error ? error : new Error(String(error));
        }

        const info = classifyProviderError(error);
        if (info.rateLimited || info.serverError) {
          const cooldownUntil = this.startCooldown(name, info);
          console.info(
            `[ModelRouter] Provider "${name}" in cooldown until ${new Date(cooldownUntil).toISOString()} (${info.retryAfterMs ?? this.cooldownMs}ms)`
          );
        }
        // Otros errores (timeout, red, aborto por timeout propio) solo pasan al fallback.
      }
    }

    // Reintento con el primario después de 5s (si no está en cooldown): da una
    // segunda oportunidad al proveedor preferente cuando todos fallaron, por
    // ejemplo ante un rate limit momentáneo.
    const primaryName = this.order[0];
    if (
      primaryName &&
      this.providers.has(primaryName) &&
      !this.isInCooldown(primaryName, Date.now()) &&
      !this.isCircuitOpen(primaryName)
    ) {
      console.info(`[ModelRouter] All providers failed. Retrying primary "${primaryName}" after 5s delay...`);

      // Esperar 5s antes de reintentar (dar tiempo a que pase un rate limit momentáneo)
      await new Promise((resolve) => setTimeout(resolve, 5000));

      // Verificar que no se canceló durante la espera
      if (signal?.aborted) {
        console.error(`[ModelRouter] Request cancelled during retry delay`);
        throw lastError instanceof Error ? lastError : new Error(String(lastError));
      }

      const primaryProvider = this.providers.get(primaryName)!;
      attempted.push(primaryName);
      try {
        const response = await this.callWithTimeout(primaryProvider, messages, tools, signal);

        if (response.finishReason === 'error') {
          throw new Error(`El proveedor ${primaryName} no devolvió respuesta en retry`);
        }

        if (response.usage && onUsage) {
          try {
            onUsage(response.usage);
          } catch {
            // El callback de usage nunca rompe la llamada.
          }
        }

        // Éxito en retry: limpiar cooldown y contador de fallos
        this.cooldowns.delete(primaryName);
        this.failureCounters.delete(primaryName);

        const totalElapsed = Date.now() - startTime;
        console.info(`[ModelRouter] Retry succeeded with primary "${primaryName}" after ${totalElapsed}ms`);

        return { response, provider: primaryProvider, model: primaryProvider.model ?? primaryName };
      } catch (retryError) {
        lastError = retryError;
        console.error(`[ModelRouter] Retry with primary "${primaryName}" also failed`);
      }
    }

    const aggregated = new AllProvidersFailedError(attempted.length > 0 ? attempted : this.getProviderNames());
    if (lastError !== undefined) {
      (aggregated as { cause?: unknown }).cause = lastError;
    }
    throw aggregated;
  }

  // Streaming con la misma estrategia que chat(): primario primero, fallbacks en
  // orden solo ante error/timeout/429, cooldown incluido.
  // - Si un proveedor no implementa chatStream, se usa chat() y la respuesta se
  //   emite como un solo token seguido de done.
  // - El timeout por intento (AGENT_REQUEST_TIMEOUT_MS) aplica hasta el primer
  //   evento; una vez que el stream emite contenido, el deadline global (signal
  //   externo) es el que corta. Tras el primer evento no hay cambio de proveedor:
  //   el contenido parcial ya llegó al cliente.
  // - onSelected informa del proveedor/modelo realmente usado antes del primer token.
  async *chatStream(
    messages: Message[],
    tools?: ToolDefinition[],
    signal?: AbortSignal,
    onUsage?: UsageCallback,
    options?: RouterChatOptions,
    onSelected?: StreamSelectedCallback
  ): AsyncGenerator<StreamEvent> {
    if (!this.hasProviders()) {
      throw new NoProvidersAvailableError();
    }

    const attempted: string[] = [];
    let lastError: unknown;
    const startTime = Date.now();

    for (const name of this.buildAttemptOrder(options)) {
      const provider = this.providers.get(name)!;
      attempted.push(name);

      const attempt = this.createStreamAttempt(signal);
      let selected = false;
      const select = (): void => {
        if (selected) return;
        selected = true;
        // Éxito: se limpia cualquier cooldown previo del proveedor y el
        // contador de fallos consecutivos (circuito cerrado de nuevo).
        this.cooldowns.delete(name);
        this.failureCounters.delete(name);
        const totalElapsed = Date.now() - startTime;
        console.info(`[ModelRouter] Stream provider "${name}" succeeded after ${totalElapsed}ms`);
        onSelected?.(provider, provider.model ?? name);
      };

      try {
        if (typeof provider.chatStream === 'function') {
          // Se pasa el CONTROLLER (no solo su signal): streamFromProvider
          // necesita abortar el intento por timeout del primer evento.
          yield* this.streamFromProvider(provider, messages, tools, attempt.controller, select, onUsage);
          return;
        }

        // Sin chatStream: chat() completo emitido como un solo token + done.
        const response = await this.callWithTimeout(provider, messages, tools, signal);
        if (response.finishReason === 'error') {
          throw new Error(`El proveedor ${name} no devolvió respuesta`);
        }
        if (response.usage && onUsage) {
          try {
            onUsage(response.usage);
          } catch {
            // El callback de usage nunca rompe la llamada.
          }
        }
        select();
        if (response.content) {
          yield { type: 'token', delta: response.content };
        }
        if (response.toolCalls && response.toolCalls.length > 0) {
          yield { type: 'tool_calls', calls: response.toolCalls };
        }
        yield { type: 'done', ...(response.usage && { usage: response.usage }) };
        return;
      } catch (error) {
        attempt.dispose();

        // Incrementar contador de fallos consecutivos y abrir circuito si supera el umbral.
        const currentCount = (this.failureCounters.get(name) ?? 0) + 1;
        this.failureCounters.set(name, currentCount);
        this.openCircuitIfNecessary(name);
        console.warn(`[ModelRouter] Stream provider "${name}" failed (consecutive: ${currentCount})`);

        // Detailed failure logging for stream provider diagnostics.
        const errorType = classifyProviderError(error);
        const elapsedMs = Date.now() - startTime;
        console.warn(`[ModelRouter] Stream provider "${name}" failed after ${elapsedMs}ms:`, {
          errorType: errorType.rateLimited ? 'rate_limited' : errorType.serverError ? 'server_error' : 'other',
          statusCode: readErrorStatusCode(error),
          message: error instanceof Error ? error.message : String(error),
        });

        // Cancelación externa (usuario/deadline global): no se prueban más fallbacks.
        if (signal?.aborted) {
          console.error(`[ModelRouter] Stream request cancelled by client/deadline`);
          throw error instanceof Error ? error : new Error(String(error));
        }
        // Si ya se seleccionó el proveedor (se emitieron eventos), el contenido
        // parcial llegó al cliente: no hay fallback limpio, se propaga el error.
        if (selected) {
          console.error(`[ModelRouter] Stream failed after provider selected (partial content sent to client)`);
          throw error instanceof Error ? error : new Error(String(error));
        }

        lastError = error;
        const info = classifyProviderError(error);
        if (info.rateLimited || info.serverError) {
          const cooldownUntil = this.startCooldown(name, info);
          console.info(
            `[ModelRouter] Stream provider "${name}" in cooldown until ${new Date(cooldownUntil).toISOString()} (${info.retryAfterMs ?? this.cooldownMs}ms)`
          );
        }
        // Otros errores (timeout, red, stream vacío) pasan al siguiente proveedor.
      } finally {
        attempt.dispose();
      }
    }

    // Reintento con el primario después de 5s (misma estrategia que chat()):
    // da una segunda oportunidad al proveedor preferente cuando todos fallaron,
    // por ejemplo ante un rate limit momentáneo. Se omite si el primario está
    // en cooldown o con el circuito abierto.
    const primaryName = this.order[0];
    if (
      primaryName &&
      this.providers.has(primaryName) &&
      !this.isInCooldown(primaryName, Date.now()) &&
      !this.isCircuitOpen(primaryName)
    ) {
      console.info(`[ModelRouter] All providers failed on stream. Retrying primary "${primaryName}" after 5s delay...`);

      // Esperar 5s antes de reintentar (dar tiempo a que pase un rate limit momentáneo)
      await new Promise((resolve) => setTimeout(resolve, 5000));

      // Verificar que no se canceló durante la espera
      if (signal?.aborted) {
        console.error(`[ModelRouter] Stream request cancelled during retry delay`);
        throw lastError instanceof Error ? lastError : new Error(String(lastError));
      }

      const primaryProvider = this.providers.get(primaryName)!;
      attempted.push(primaryName);

      const retryAttempt = this.createStreamAttempt(signal);
      let retrySelected = false;
      const retrySelect = (): void => {
        if (retrySelected) return;
        retrySelected = true;
        // Éxito en retry: se limpia cualquier cooldown previo del proveedor y el
        // contador de fallos consecutivos (circuito cerrado de nuevo).
        this.cooldowns.delete(primaryName);
        this.failureCounters.delete(primaryName);
        const totalElapsed = Date.now() - startTime;
        console.info(`[ModelRouter] Stream retry succeeded with primary "${primaryName}" after ${totalElapsed}ms`);
        onSelected?.(primaryProvider, primaryProvider.model ?? primaryName);
      };

      try {
        if (typeof primaryProvider.chatStream === 'function') {
          yield* this.streamFromProvider(primaryProvider, messages, tools, retryAttempt.controller, retrySelect, onUsage);
          return;
        }

        // Sin chatStream: chat() completo emitido como un solo token + done.
        const response = await this.callWithTimeout(primaryProvider, messages, tools, signal);
        if (response.finishReason === 'error') {
          throw new Error(`El proveedor ${primaryName} no devolvió respuesta en retry`);
        }
        if (response.usage && onUsage) {
          try {
            onUsage(response.usage);
          } catch {
            // El callback de usage nunca rompe la llamada.
          }
        }
        retrySelect();
        if (response.content) {
          yield { type: 'token', delta: response.content };
        }
        if (response.toolCalls && response.toolCalls.length > 0) {
          yield { type: 'tool_calls', calls: response.toolCalls };
        }
        yield { type: 'done', ...(response.usage && { usage: response.usage }) };
        return;
      } catch (retryError) {
        lastError = retryError;
        console.error(`[ModelRouter] Stream retry with primary "${primaryName}" also failed`);
      } finally {
        retryAttempt.dispose();
      }
    }

    const aggregated = new AllProvidersFailedError(attempted.length > 0 ? attempted : this.getProviderNames());
    if (lastError !== undefined) {
      (aggregated as { cause?: unknown }).cause = lastError;
    }
    throw aggregated;
  }

  // Controlador por intento de streaming: propaga el aborto externo al provider.
  private createStreamAttempt(outerSignal?: AbortSignal): {
    controller: AbortController;
    dispose: () => void;
  } {
    const controller = new AbortController();
    const onOuterAbort = (): void => controller.abort();
    outerSignal?.addEventListener('abort', onOuterAbort, { once: true });
    return {
      controller,
      dispose: () => outerSignal?.removeEventListener('abort', onOuterAbort),
    };
  }

  // Consume el stream de un proveedor aplicando el timeout de primer evento:
  // si no emite nada en AGENT_REQUEST_TIMEOUT_MS se aborta el intento (vía el
  // AbortController del intento: AbortSignal no tiene .abort()) y el router
  // prueba el siguiente proveedor.
  private async *streamFromProvider(
    provider: LLMProvider,
    messages: Message[],
    tools: ToolDefinition[] | undefined,
    attemptController: AbortController,
    select: () => void,
    onUsage?: UsageCallback
  ): AsyncGenerator<StreamEvent> {
    const stream = provider.chatStream!(messages, tools, { signal: attemptController.signal });

    let emittedAny = false;
    const timer = setTimeout(() => attemptController.abort(), this.requestTimeoutMs);
    (timer as { unref?: () => void }).unref?.();

    try {
      for await (const event of stream) {
        // El stream está vivo: el deadline global (signal externo) gobierna a partir de aquí.
        clearTimeout(timer);
        if (event.type === 'token' || event.type === 'tool_calls') {
          emittedAny = true;
          select();
          yield event;
        } else if (event.type === 'done') {
          if (event.usage && onUsage) {
            try {
              onUsage(event.usage);
            } catch {
              // El callback de usage nunca rompe el stream.
            }
          }
          yield event;
        }
      }
      if (!emittedAny) {
        // Stream sin contenido: se trata como fallo para probar el siguiente proveedor.
        throw new Error(`El proveedor ${provider.name} no emitió eventos de streaming`);
      }
    } finally {
      clearTimeout(timer);
    }
  }

  // Orden de intentos: preferred (si corresponde), luego primario, luego fallbacks.
  // Se saltan los proveedores en cooldown, con circuito abierto o excluidos explícitamente.
  private buildAttemptOrder(options?: RouterChatOptions): string[] {
    const excluded = new Set(options?.exclude ?? []);
    const now = Date.now();
    const available = this.order.filter(
      (name) =>
        this.providers.has(name) &&
        !excluded.has(name) &&
        !this.isInCooldown(name, now) &&
        !this.isCircuitOpen(name) // excluir circuitos abiertos
    );

    // Log providers currently in cooldown for diagnostics.
    const inCooldown = this.order.filter((name) => this.isInCooldown(name, now));
    if (inCooldown.length > 0) {
      console.info(`[ModelRouter] Providers in cooldown: ${inCooldown.join(', ')}`);
    }

    // Log providers with open circuit for diagnostics.
    const circuitsOpen = this.order.filter((name) => this.isCircuitOpen(name));
    if (circuitsOpen.length > 0) {
      console.info(`[ModelRouter] Providers with circuit open: ${circuitsOpen.join(', ')}`);
    }

    const ordered: string[] = [];
    if (options?.preferred && available.includes(options.preferred)) {
      ordered.push(options.preferred);
    }
    for (const name of available) {
      if (!ordered.includes(name)) ordered.push(name);
    }

    if (ordered.length > 0) {
      console.debug(`[ModelRouter] Attempt order: ${ordered.join(' → ')}`);
    }

    return ordered;
  }

  private isInCooldown(name: string, now: number): boolean {
    const until = this.cooldowns.get(name);
    return until !== undefined && now < until;
  }

  // Verifica si el circuito de un proveedor está abierto (3+ fallos consecutivos).
  // Si está abierto, retorna true y NO se debe intentar ese proveedor.
  private isCircuitOpen(name: string): boolean {
    const until = this.circuitOpenUntil.get(name);
    if (until === undefined) return false;
    const now = Date.now();
    if (now >= until) {
      // Circuito expiró: resetear contador y permitir reintentos
      this.circuitOpenUntil.delete(name);
      this.failureCounters.delete(name);
      return false;
    }
    return true;
  }

  // Abre el circuito de un proveedor por 5min (300000ms) si tiene 3+ fallos consecutivos.
  private openCircuitIfNecessary(name: string): void {
    const failures = this.failureCounters.get(name) ?? 0;
    if (failures >= 3 && !this.isCircuitOpen(name)) {
      const circuitUntil = Date.now() + 300000; // 5min
      this.circuitOpenUntil.set(name, circuitUntil);
      console.warn(
        `[ModelRouter] Circuit OPEN for provider "${name}" until ${new Date(circuitUntil).toISOString()} (${failures} consecutive failures)`
      );
    }
  }

  // Activa el cooldown del proveedor: Retry-After si está disponible, si no AGENT_COOLDOWN_MS.
  // Retorna el timestamp (ms) hasta el que el proveedor está en cooldown.
  private startCooldown(
    name: string,
    info: ReturnType<typeof classifyProviderError>
  ): number {
    const ms = info.retryAfterMs !== undefined && info.retryAfterMs > 0 ? info.retryAfterMs : this.cooldownMs;
    const cooldownUntil = Date.now() + ms;
    this.cooldowns.set(name, cooldownUntil);
    return cooldownUntil;
  }

  // Ejecuta una llamada al provider con timeout propio vía AbortController.
  private async callWithTimeout(
    provider: LLMProvider,
    messages: Message[],
    tools: ToolDefinition[] | undefined,
    outerSignal?: AbortSignal
  ): Promise<LLMResponse> {
    const controller = new AbortController();
    const chatOptions: ChatOptions = { signal: controller.signal };

    // Si el signal externo aborta, se cancela la llamada en curso.
    const onOuterAbort = (): void => controller.abort();
    outerSignal?.addEventListener('abort', onOuterAbort, { once: true });

    const timer = setTimeout(
      () => controller.abort(),
      this.requestTimeoutMs
    );
    // No mantener vivo el proceso solo por el timer.
    (timer as { unref?: () => void }).unref?.();

    try {
      return await provider.chat(messages, tools, chatOptions);
    } catch (error) {
      // Aborto por timeout propio vs. cancelación externa: el router decide el siguiente paso.
      if (isAbortError(error) && outerSignal?.aborted) {
        throw error;
      }
      throw error;
    } finally {
      clearTimeout(timer);
      outerSignal?.removeEventListener('abort', onOuterAbort);
    }
  }
}
