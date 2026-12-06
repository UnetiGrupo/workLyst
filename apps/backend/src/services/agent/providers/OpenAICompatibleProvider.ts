import OpenAI from 'openai';
import type {
  ChatCompletionMessageFunctionToolCall,
  ChatCompletionMessageParam,
  ChatCompletionTool,
} from 'openai/resources/chat/completions';
import { LLMProvider, Message, ToolDefinition, LLMResponse, ToolCall, ChatOptions, TokenUsage, StreamEvent } from './types';

// Base para proveedores con API compatible con OpenAI (OpenRouter, Groq, ...).
export abstract class OpenAICompatibleProvider implements LLMProvider {
  abstract name: string;
  protected client: OpenAI;
  model: string;

  protected constructor(options: { baseURL: string; apiKey: string; model: string }) {
    this.client = new OpenAI({
      baseURL: options.baseURL,
      apiKey: options.apiKey,
    });
    this.model = options.model;
  }

  async chat(messages: Message[], tools?: ToolDefinition[], options?: ChatOptions): Promise<LLMResponse> {
    const openaiMessages = this.toOpenAIMessages(messages);
    const openaiTools = this.toOpenAITools(tools);

    // El timeout y la cancelación se controlan desde fuera vía AbortSignal.
    const completion = await this.client.chat.completions.create(
      {
        model: this.model,
        messages: openaiMessages,
        ...(openaiTools && { tools: openaiTools }),
      },
      { signal: options?.signal },
    );

    const choice = completion.choices[0];
    const message = choice?.message;

    const toolCalls: ToolCall[] = (message?.tool_calls ?? [])
      .filter(
        (toolCall): toolCall is ChatCompletionMessageFunctionToolCall =>
          toolCall.type === 'function'
      )
      .map((toolCall) => ({
        id: toolCall.id,
        name: toolCall.function.name,
        arguments: this.parseArguments(toolCall.function.arguments),
      }));

    const finishReason =
      choice?.finish_reason === 'tool_calls'
        ? 'tool_calls'
        : choice?.finish_reason === 'stop'
          ? 'stop'
          : 'error';

    const usage = this.toUsage(completion.usage);

    return {
      content: message?.content ?? null,
      ...(toolCalls.length > 0 && { toolCalls }),
      finishReason,
      ...(usage && { usage }),
    };
  }

  // Streaming con el SDK de openai: chunks con delta.content y delta.tool_calls
  // (parciales acumulables por índice). Al terminar emite las tool calls
  // completas (si las hay) y done.
  async *chatStream(messages: Message[], tools?: ToolDefinition[], options?: ChatOptions): AsyncGenerator<StreamEvent> {
    const openaiMessages = this.toOpenAIMessages(messages);
    const openaiTools = this.toOpenAITools(tools);

    const stream = await this.client.chat.completions.create(
      {
        model: this.model,
        messages: openaiMessages,
        ...(openaiTools && { tools: openaiTools }),
        stream: true,
      },
      { signal: options?.signal },
    );

    // Acumulación de tool calls parciales: llegan troceados por índice.
    const partialCalls = new Map<number, { id: string; name: string; arguments: string }>();

    for await (const chunk of stream) {
      const choice = chunk.choices[0];
      const delta = choice?.delta;

      if (typeof delta?.content === 'string' && delta.content.length > 0) {
        yield { type: 'token', delta: delta.content };
      }

      for (const fragment of delta?.tool_calls ?? []) {
        const index = fragment.index ?? 0;
        const current = partialCalls.get(index) ?? { id: '', name: '', arguments: '' };
        if (fragment.id) current.id = fragment.id;
        if (fragment.function?.name) current.name = fragment.function.name;
        if (fragment.function?.arguments) current.arguments += fragment.function.arguments;
        partialCalls.set(index, current);
      }
    }

    const toolCalls: ToolCall[] = [...partialCalls.entries()]
      .sort(([a], [b]) => a - b)
      .filter(([, call]) => call.name.length > 0)
      .map(([, call]) => ({
        id: call.id || `call_${Date.now()}_${call.name}`,
        name: call.name,
        arguments: this.parseArguments(call.arguments),
      }));

    if (toolCalls.length > 0) {
      yield { type: 'tool_calls', calls: toolCalls };
    }
    yield { type: 'done' };
  }

  // Mapea el usage del SDK al contrato del agente (opcional).
  private toUsage(usage?: {
    prompt_tokens?: number | null;
    completion_tokens?: number | null;
  }): TokenUsage | undefined {
    if (!usage) return undefined;
    const tokensIn = typeof usage.prompt_tokens === 'number' ? usage.prompt_tokens : undefined;
    const tokensOut = typeof usage.completion_tokens === 'number' ? usage.completion_tokens : undefined;
    if (tokensIn === undefined && tokensOut === undefined) return undefined;
    return { tokensIn, tokensOut };
  }

  // Convierte Message[] al formato de mensajes de OpenAI.
  private toOpenAIMessages(messages: Message[]): ChatCompletionMessageParam[] {
    return messages.map((message) => {
      if (message.role === 'tool') {
        return {
          role: 'tool',
          content: message.content ?? '',
          tool_call_id: message.toolCallId ?? '',
        } as ChatCompletionMessageParam;
      }

      if (message.toolCalls && message.toolCalls.length > 0) {
        return {
          role: message.role,
          content: message.content ?? null,
          tool_calls: message.toolCalls.map((toolCall) => ({
            id: toolCall.id,
            type: 'function' as const,
            function: {
              name: toolCall.name,
              arguments: JSON.stringify(toolCall.arguments),
            },
          })),
        } as ChatCompletionMessageParam;
      }

      return {
        role: message.role,
        content: message.content ?? '',
      } as ChatCompletionMessageParam;
    });
  }

  // Convierte ToolDefinition[] al formato tools de OpenAI.
  private toOpenAITools(tools?: ToolDefinition[]): ChatCompletionTool[] | undefined {
    if (!tools || tools.length === 0) return undefined;
    return tools.map((tool) => ({
      type: 'function' as const,
      function: {
        name: tool.function.name,
        description: tool.function.description,
        parameters: tool.function.parameters,
      },
    }));
  }

  // Los arguments llegan como string JSON; si no parsean, devolvemos objeto vacío.
  private parseArguments(raw: string): Record<string, any> {
    try {
      const parsed = JSON.parse(raw);
      return typeof parsed === 'object' && parsed !== null ? parsed : {};
    } catch {
      return {};
    }
  }
}
