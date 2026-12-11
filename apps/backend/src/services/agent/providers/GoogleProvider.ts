import { GoogleGenAI, Content, Part, FunctionDeclaration, Type, GenerateContentParameters, GenerateContentConfig, Tool, GenerateContentResponse } from '@google/genai';
import { LLMProvider, Message, ToolDefinition, LLMResponse, ToolCall, ChatOptions, TokenUsage, StreamEvent } from './types';

// Proveedor de Google Gemini usando el SDK oficial @google/genai.
export class GoogleProvider implements LLMProvider {
  name = 'google';
  private client: GoogleGenAI;
  model: string;

  constructor() {
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) throw new Error('GEMINI_API_KEY no configurada');
    this.client = new GoogleGenAI({ apiKey });
    this.model = process.env.AGENT_MODEL_GOOGLE || 'gemini-2.0-flash-exp';
  }

  async chat(messages: Message[], tools?: ToolDefinition[], options?: ChatOptions): Promise<LLMResponse> {
    const { contents, systemInstruction } = this.toContents(messages);
    const functionDeclarations = this.toFunctionDeclarations(tools);

    const config: GenerateContentConfig = {
      // Cancelación cooperativa: el SDK corta la petición HTTP si el signal se aborta.
      ...(options?.signal && { abortSignal: options.signal }),
    };
    if (systemInstruction !== undefined) {
      config.systemInstruction = systemInstruction;
    }
    if (functionDeclarations && functionDeclarations.length > 0) {
      const geminiTool: Tool = { functionDeclarations };
      config.tools = [geminiTool];
    }

    const request: GenerateContentParameters = {
      model: this.model,
      contents,
      config,
    };

    const response = await this.client.models.generateContent(request);

    const candidate = response.candidates?.[0];
    const parts = candidate?.content?.parts ?? [];

    const text = parts
      .map((part) => (typeof part.text === 'string' ? part.text : ''))
      .join('');

    const toolCalls: ToolCall[] = parts
      .filter((part) => part.functionCall)
      .map((part, index) => ({
        id: part.functionCall?.id || `call_${Date.now()}_${index}`,
        name: part.functionCall!.name!,
        arguments: (part.functionCall!.args as Record<string, any>) ?? {},
        // Gemini 3.x requiere thought_signature para functionCall con thinking
        thoughtSignature: part.thoughtSignature,
      }));

    const usage = this.toUsage(response.usageMetadata);

    if (toolCalls.length > 0) {
      return {
        content: text || null,
        toolCalls,
        finishReason: 'tool_calls',
        ...(usage && { usage }),
      };
    }

    if (text) {
      return { content: text, finishReason: 'stop', ...(usage && { usage }) };
    }

    return { content: null, finishReason: 'error' };
  }

  // Streaming nativo de Gemini con generateContentStream (async generator del SDK).
  // Emite deltas de texto conforme llegan y, si el modelo pide herramientas,
  // acumula los functionCall y los entrega completos en un evento tool_calls.
  async *chatStream(messages: Message[], tools?: ToolDefinition[], options?: ChatOptions): AsyncGenerator<StreamEvent> {
    const { contents, systemInstruction } = this.toContents(messages);
    const functionDeclarations = this.toFunctionDeclarations(tools);

    const config: GenerateContentConfig = {
      ...(options?.signal && { abortSignal: options.signal }),
    };
    if (systemInstruction !== undefined) {
      config.systemInstruction = systemInstruction;
    }
    if (functionDeclarations && functionDeclarations.length > 0) {
      const geminiTool: Tool = { functionDeclarations };
      config.tools = [geminiTool];
    }

    const request: GenerateContentParameters = {
      model: this.model,
      contents,
      config,
    };

    const stream = await this.client.models.generateContentStream(request);

    let toolCalls: ToolCall[] = [];
    let usage: TokenUsage | undefined;

    for await (const chunk of stream) {
      const chunkUsage = this.toUsage(this.usageMetadataOf(chunk));
      if (chunkUsage) usage = chunkUsage;

      const parts = chunk.candidates?.[0]?.content?.parts ?? [];
      for (const part of parts) {
        if (typeof part.text === 'string' && part.text.length > 0) {
          yield { type: 'token', delta: part.text };
        }
        if (part.functionCall) {
          toolCalls = [
            ...toolCalls,
            {
              id: part.functionCall.id || `call_${Date.now()}_${toolCalls.length}`,
              name: part.functionCall.name!,
              arguments: (part.functionCall.args as Record<string, any>) ?? {},
              // Gemini 3.x requiere thought_signature para functionCall con thinking
              thoughtSignature: part.thoughtSignature,
            },
          ];
        }
      }
    }

    if (toolCalls.length > 0) {
      yield { type: 'tool_calls', calls: toolCalls };
    }
    yield { type: 'done', ...(usage && { usage }) };
  }

  // usageMetadata puede no venir tipado en todas las versiones del SDK: acceso defensivo.
  private usageMetadataOf(chunk: GenerateContentResponse): { promptTokenCount?: number; candidatesTokenCount?: number } | undefined {
    return (chunk as { usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number } }).usageMetadata;
  }

  // Mapea usageMetadata de Gemini al contrato del agente (opcional).
  private toUsage(
    usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number } | null
  ): TokenUsage | undefined {
    if (!usageMetadata) return undefined;
    const tokensIn = typeof usageMetadata.promptTokenCount === 'number' ? usageMetadata.promptTokenCount : undefined;
    const tokensOut =
      typeof usageMetadata.candidatesTokenCount === 'number' ? usageMetadata.candidatesTokenCount : undefined;
    if (tokensIn === undefined && tokensOut === undefined) return undefined;
    return { tokensIn, tokensOut };
  }

  // Convierte Message[] al formato contents de Google y extrae el system instruction.
  private toContents(messages: Message[]): { contents: Content[]; systemInstruction?: string } {
    const contents: Content[] = [];
    let systemInstruction: string | undefined;

    for (const message of messages) {
      if (message.role === 'system') {
        if (message.content) {
          systemInstruction = systemInstruction
            ? `${systemInstruction}\n${message.content}`
            : message.content;
        }
        continue;
      }

      if (message.role === 'tool') {
        const responsePart: Part = {
          functionResponse: {
            name: message.name || message.toolCallId || 'tool',
            response: { result: message.content ?? '' },
          },
        };
        contents.push({ role: 'user', parts: [responsePart] });
        continue;
      }

      const parts: Part[] = [];
      if (message.content) {
        parts.push({ text: message.content });
      }
      if (message.toolCalls) {
        for (const toolCall of message.toolCalls) {
          const part: Part = {
            functionCall: { name: toolCall.name, args: toolCall.arguments },
          };
          // Gemini 3.x requiere thought_signature en functionCall del historial
          if (toolCall.thoughtSignature) {
            (part as any).thoughtSignature = toolCall.thoughtSignature;
          }
          parts.push(part);
        }
      }
      if (parts.length === 0) continue;

      contents.push({
        role: message.role === 'assistant' ? 'model' : 'user',
        parts,
      });
    }

    return { contents, systemInstruction };
  }

  // Convierte ToolDefinition[] a functionDeclarations de Google.
  private toFunctionDeclarations(tools?: ToolDefinition[]): FunctionDeclaration[] | undefined {
    if (!tools || tools.length === 0) return undefined;
    return tools.map((tool) => ({
      name: tool.function.name,
      description: tool.function.description,
      parameters: this.convertSchema(tool.function.parameters),
    }));
  }

  // Google usa types en MAYÚSCULAS ('OBJECT', 'STRING', ...); convertimos el schema JSON recursivamente.
  private convertSchema(schema: Record<string, any>): Record<string, any> {
    const result: Record<string, any> = { ...schema };

    if (typeof schema.type === 'string') {
      result.type = schema.type.toUpperCase() as Type;
    }
    if (schema.properties) {
      result.properties = Object.fromEntries(
        Object.entries(schema.properties).map(([key, value]) => [
          key,
          this.convertSchema(value as Record<string, any>),
        ])
      );
    }
    if (Array.isArray(schema.items)) {
      result.items = schema.items.map((item: any) => this.convertSchema(item));
    } else if (schema.items && typeof schema.items === 'object') {
      result.items = this.convertSchema(schema.items);
    }
    return result;
  }
}
