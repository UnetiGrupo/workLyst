import { GoogleGenAI, Content, Part, FunctionDeclaration, Type, GenerateContentParameters, GenerateContentConfig, Tool } from '@google/genai';
import { LLMProvider, Message, ToolDefinition, LLMResponse, ToolCall } from './types';

// Proveedor de Google Gemini usando el SDK oficial @google/genai.
export class GoogleProvider implements LLMProvider {
  name = 'google';
  private client: GoogleGenAI;
  private model: string;

  constructor() {
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) throw new Error('GEMINI_API_KEY no configurada');
    this.client = new GoogleGenAI({ apiKey });
    this.model = process.env.AGENT_MODEL_GOOGLE || 'gemini-2.0-flash-exp';
  }

  async chat(messages: Message[], tools?: ToolDefinition[]): Promise<LLMResponse> {
    const { contents, systemInstruction } = this.toContents(messages);
    const functionDeclarations = this.toFunctionDeclarations(tools);

    const config: GenerateContentConfig = {};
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
      }));

    if (toolCalls.length > 0) {
      return { content: text || null, toolCalls, finishReason: 'tool_calls' };
    }

    if (text) {
      return { content: text, finishReason: 'stop' };
    }

    return { content: null, finishReason: 'error' };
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
          parts.push({
            functionCall: { name: toolCall.name, args: toolCall.arguments },
          });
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
