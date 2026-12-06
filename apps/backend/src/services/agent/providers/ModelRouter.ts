import { LLMProvider, Message, ToolDefinition, LLMResponse, ChatOptions, TokenUsage, StreamEvent } from './types';
import { GoogleProvider } from './GoogleProvider';
import { GroqProvider } from './GroqProvider';
import { OpenRouterProvider } from './OpenRouterProvider';
import { classifyProviderError, isAbortError } from './providerErrors';

// Callback opcional para registrar el consumo de tokens de cada llamada exitosa.
export type UsageCallback = (usage: TokenUsage) => void;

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
      options?.requestTimeoutMs ?? Number(process.env.AGENT_REQUEST_TIMEOUT_MS || 15000);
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

        // Éxito: se limpia cualquier cooldown previo del proveedor.
        this.cooldowns.delete(name);

        return { response, provider, model: provider.model ?? name };
      } catch (error) {
        lastError = error;

        // Cancelación externa (usuario/deadline global): no se prueban más fallbacks.
        if (signal?.aborted) {
          throw error instanceof Error ? error : new Error(String(error));
        }

        const info = classifyProviderError(error);
        if (info.rateLimited || info.serverError) {
          this.startCooldown(name, info);
        }
        // Otros errores (timeout, red, aborto por timeout propio) solo pasan al fallback.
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

    for (const name of this.buildAttemptOrder(options)) {
      const provider = this.providers.get(name)!;
      attempted.push(name);

      const attempt = this.createStreamAttempt(signal);
      let selected = false;
      const select = (): void => {
        if (selected) return;
        selected = true;
        // Éxito: se limpia cualquier cooldown previo del proveedor.
        this.cooldowns.delete(name);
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

        // Cancelación externa (usuario/deadline global): no se prueban más fallbacks.
        if (signal?.aborted) {
          throw error instanceof Error ? error : new Error(String(error));
        }
        // Si ya se seleccionó el proveedor (se emitieron eventos), el contenido
        // parcial llegó al cliente: no hay fallback limpio, se propaga el error.
        if (selected) {
          throw error instanceof Error ? error : new Error(String(error));
        }

        lastError = error;
        const info = classifyProviderError(error);
        if (info.rateLimited || info.serverError) {
          this.startCooldown(name, info);
        }
        // Otros errores (timeout, red, stream vacío) pasan al siguiente proveedor.
      } finally {
        attempt.dispose();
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
  // Se saltan los proveedores en cooldown o excluidos explícitamente.
  private buildAttemptOrder(options?: RouterChatOptions): string[] {
    const excluded = new Set(options?.exclude ?? []);
    const now = Date.now();
    const available = this.order.filter(
      (name) => this.providers.has(name) && !excluded.has(name) && !this.isInCooldown(name, now)
    );

    const ordered: string[] = [];
    if (options?.preferred && available.includes(options.preferred)) {
      ordered.push(options.preferred);
    }
    for (const name of available) {
      if (!ordered.includes(name)) ordered.push(name);
    }
    return ordered;
  }

  private isInCooldown(name: string, now: number): boolean {
    const until = this.cooldowns.get(name);
    return until !== undefined && now < until;
  }

  // Activa el cooldown del proveedor: Retry-After si está disponible, si no AGENT_COOLDOWN_MS.
  private startCooldown(
    name: string,
    info: ReturnType<typeof classifyProviderError>
  ): void {
    const ms = info.retryAfterMs !== undefined && info.retryAfterMs > 0 ? info.retryAfterMs : this.cooldownMs;
    this.cooldowns.set(name, Date.now() + ms);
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
