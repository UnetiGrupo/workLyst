// Tipos base del agente: mensajes, herramientas y contrato de proveedores LLM.

export interface Message {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string | null;
  toolCalls?: ToolCall[];
  toolCallId?: string;
  name?: string;
}

export interface ToolDefinition {
  type: 'function';
  function: {
    name: string;
    description: string;
    parameters: {
      type: 'object';
      properties: Record<string, any>;
      required?: string[];
    };
  };
}

export interface ToolCall {
  id: string;
  name: string;
  arguments: Record<string, any>;
  // thoughtSignature de Gemini 3.x (modelos con thinking). Requiere preservar
  // el signature original del modelo al reenviar functionCall en el historial.
  thoughtSignature?: string;
}

// Consumo de tokens informado por el proveedor (opcional en la v1).
export interface TokenUsage {
  tokensIn?: number;
  tokensOut?: number;
}

export interface LLMResponse {
  content: string | null;
  toolCalls?: ToolCall[];
  finishReason: 'stop' | 'tool_calls' | 'error';
  usage?: TokenUsage;
}

// Opciones por llamada al LLM (cancelación cooperativa con AbortSignal).
export interface ChatOptions {
  signal?: AbortSignal;
}

// Evento de streaming emitido por un proveedor LLM (contrato agnóstico al SDK).
// - token: delta incremental de texto.
// - tool_calls: el modelo pide ejecutar herramientas (llegan completas).
// - done: fin de la respuesta, con el uso de tokens si el proveedor lo informa.
export type StreamEvent =
  | { type: 'token'; delta: string }
  | { type: 'tool_calls'; calls: ToolCall[] }
  | { type: 'done'; usage?: TokenUsage };

export interface LLMProvider {
  name: string;
  // Nombre del modelo usado (informativo; el ModelRouter lo devuelve en la respuesta).
  model?: string;
  chat(messages: Message[], tools?: ToolDefinition[], options?: ChatOptions): Promise<LLMResponse>;
  // Streaming opcional: los proveedores que no lo soportan pueden omitirlo.
  // El ModelRouter usa chat() como fallback y emite la respuesta en un solo token.
  chatStream?(
    messages: Message[],
    tools?: ToolDefinition[],
    options?: ChatOptions
  ): AsyncIterable<StreamEvent>;
}
