/**
 * Servicio API para el agente conversacional de WorkLyst.
 */
import { api } from "#/lib/api";

export interface AgentChatResponse {
  reply: string;
  provider: string;
  toolCallsUsed: string[];
}

export interface AgentMessage {
  id: string;
  role: "user" | "agent";
  content: string;
  timestamp: Date;
  provider?: string;
}

export const agentApi = {
  /**
   * Envía un mensaje al agente y devuelve la respuesta.
   */
  async sendMessage(message: string): Promise<AgentChatResponse> {
    const response = await api.post<AgentChatResponse>("/api/agent/chat", {
      message,
    });
    return response.data;
  },
};
