import OpenAI from 'openai';
import type {
  ChatCompletionMessageFunctionToolCall,
  ChatCompletionMessageParam,
  ChatCompletionTool,
} from 'openai/resources/chat/completions';
import { LLMProvider, Message, ToolDefinition, LLMResponse, ToolCall } from './types';

// Base para proveedores con API compatible con OpenAI (OpenRouter, Mistral, ...).
export abstract class OpenAICompatibleProvider implements LLMProvider {
  abstract name: string;
  protected client: OpenAI;
  protected model: string;

  protected constructor(options: { baseURL: string; apiKey: string; model: string }) {
    this.client = new OpenAI({
      baseURL: options.baseURL,
      apiKey: options.apiKey,
    });
    this.model = options.model;
  }

  async chat(messages: Message[], tools?: ToolDefinition[]): Promise<LLMResponse> {
    const openaiMessages = this.toOpenAIMessages(messages);
    const openaiTools = this.toOpenAITools(tools);

    const completion = await this.client.chat.completions.create({
      model: this.model,
      messages: openaiMessages,
      ...(openaiTools && { tools: openaiTools }),
    });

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

    return {
      content: message?.content ?? null,
      ...(toolCalls.length > 0 && { toolCalls }),
      finishReason,
    };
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

// Proveedor de OpenRouter usando el SDK de openai con baseURL custom.
export class OpenRouterProvider extends OpenAICompatibleProvider {
  name = 'openrouter';

  constructor() {
    const apiKey = process.env.OPENROUTER_API_KEY;
    if (!apiKey) throw new Error('OPENROUTER_API_KEY no configurada');

    super({
      baseURL: 'https://openrouter.ai/api/v1',
      apiKey,
      model: process.env.AGENT_MODEL_OPENROUTER || 'meta-llama/llama-3.3-70b-instruct:free',
    });
  }
}
