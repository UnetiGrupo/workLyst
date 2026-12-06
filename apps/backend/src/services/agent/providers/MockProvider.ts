import { LLMProvider, Message, ToolDefinition, LLMResponse, ChatOptions, ToolCall } from './types';
import { createRateLimitError } from './providerErrors';

// Comportamiento inyectable del MockProvider para tests y evals.
export type MockBehavior =
  | { type: 'success'; response: LLMResponse }
  | { type: 'text'; content: string }
  | { type: 'toolCall'; name: string; args: Record<string, any>; content?: string }
  | { type: 'error'; message: string }
  | { type: 'serverError'; status: number }
  // Simula un 429; retryAfterSeconds se traduce a cabecera Retry-After.
  | { type: 'rateLimited'; retryAfterSeconds?: number }
  // No responde nunca: solo termina si el signal se aborta (timeout).
  | { type: 'timeout' };

function buildRateLimitError(retryAfterSeconds?: number): Error {
  return createRateLimitError('429 Too Many Requests', retryAfterSeconds);
}

// Provider simulado que no consume cuota ni red. Implementa el contrato LLMProvider.
export class MockProvider implements LLMProvider {
  name: string;
  model = 'mock-model';
  private behavior: (attempt: number) => MockBehavior;
  // Número de llamadas recibidas (útil para asserts en tests).
  attempts = 0;

  constructor(
    behavior: MockBehavior | ((attempt: number) => MockBehavior),
    options?: { name?: string; model?: string }
  ) {
    this.behavior = typeof behavior === 'function' ? behavior : () => behavior;
    if (options?.name) this.name = options.name;
    else this.name = 'mock';
    if (options?.model) this.model = options.model;
  }

  async chat(messages: Message[], tools?: ToolDefinition[], options?: ChatOptions): Promise<LLMResponse> {
    this.attempts += 1;
    const behavior = this.behavior(this.attempts);

    switch (behavior.type) {
      case 'success':
        return behavior.response;

      case 'text':
        return { content: behavior.content, finishReason: 'stop' };

      case 'toolCall': {
        const toolCall: ToolCall = {
          id: `call_mock_${this.attempts}`,
          name: behavior.name,
          arguments: behavior.args,
        };
        return {
          content: behavior.content ?? null,
          toolCalls: [toolCall],
          finishReason: 'tool_calls',
        };
      }

      case 'error': {
        const error = new Error(behavior.message);
        // Se simula un error genérico (no clasificable como 429/5xx).
        (error as { name: string }).name = 'MockProviderError';
        throw error;
      }

      case 'serverError': {
        const error = new Error(`HTTP ${behavior.status}`);
        (error as { status?: number }).status = behavior.status;
        throw error;
      }

      case 'rateLimited':
        throw buildRateLimitError(behavior.retryAfterSeconds);

      case 'timeout': {
        // Se resuelve solo con el aborto; si no hay signal, cuelga (los tests deben abortar).
        if (options?.signal?.aborted) {
          const aborted = new Error('The operation was aborted');
          aborted.name = 'AbortError';
          throw aborted;
        }
        return new Promise<LLMResponse>((_, reject) => {
          options?.signal?.addEventListener(
            'abort',
            () => {
              const aborted = new Error('The operation was aborted');
              aborted.name = 'AbortError';
              reject(aborted);
            },
            { once: true }
          );
        });
      }
    }
  }
}
