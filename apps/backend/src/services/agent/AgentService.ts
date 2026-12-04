import { ProviderRotator } from './providers/ProviderRotator';
import { LLMProvider, Message } from './providers/types';
import { ToolExecutor } from './tools/ToolExecutor';
import { DescriptionImprover, MIN_DESCRIPTION_LENGTH } from './tools/DescriptionImprover';
import { agentTools } from './tools/definitions';
import { SYSTEM_PROMPT } from './prompts/system';
import { buscarUsuarioPorId } from '../../models/userModel';

// Resultado del procesamiento de un mensaje del usuario
export interface AgentChatResult {
  reply: string;
  provider: string;
  toolCallsUsed: string[];
}

// Límite de iteraciones del loop de tool calls (configurable vía AGENT_MAX_ITERATIONS)
const MAX_ITERATIONS = Number(process.env.AGENT_MAX_ITERATIONS || 5);

// Tiempo máximo total de la petición en ms (configurable vía AGENT_TIMEOUT_MS)
const TIMEOUT_MS = Number(process.env.AGENT_TIMEOUT_MS || 30000);

// Habilitar mejora automática de descripciones (configurable vía AGENT_AUTO_IMPROVE)
const AUTO_IMPROVE = process.env.AGENT_AUTO_IMPROVE !== 'false';

// Orquestador del agente: loop de mensajes + tool calls.
export class AgentService {
  private rotator: ProviderRotator;
  private toolExecutor: ToolExecutor;
  private descriptionImprover: DescriptionImprover;

  constructor() {
    this.rotator = new ProviderRotator();
    this.toolExecutor = new ToolExecutor();
    this.descriptionImprover = new DescriptionImprover();
  }

  // Procesa un mensaje del usuario y devuelve la respuesta final del agente.
  async processMessage(
    userId: string,
    message: string,
    history: Message[] = []
  ): Promise<AgentChatResult> {
    // Obtener info del usuario para personalizar el system prompt
    let userName = 'Usuario';
    try {
      const user = await buscarUsuarioPorId(userId);
      if (user?.usuario) {
        userName = user.usuario;
      }
    } catch (error) {
      // Continuar con el nombre por defecto si falla
    }
    
    // System prompt dinámico con nombre del usuario
    const dynamicSystemPrompt = `${SYSTEM_PROMPT}\n\nEl usuario actual se llama "${userName}". Puedes referirte a él por su nombre cuando sea apropiado.`;
    
    const messages: Message[] = [
      { role: 'system', content: dynamicSystemPrompt },
      ...history,
      { role: 'user', content: message },
    ];

    const toolCallsUsed: string[] = [];
    // Reutiliza el proveedor elegido en iteraciones previas de la misma petición
    let preferredProvider: LLMProvider | undefined;

    // Deadline global de la petición para no dejarla colgada indefinidamente
    const deadline = Date.now() + TIMEOUT_MS;

    for (let iteration = 0; iteration < MAX_ITERATIONS; iteration++) {
      if (Date.now() >= deadline) {
        break; // Se agotó el tiempo disponible
      }

      const { response, provider } = await this.rotator.chat(messages, agentTools, preferredProvider);
      preferredProvider = provider;

      if (!response.toolCalls || response.toolCalls.length === 0) {
        return {
          reply: response.content ?? 'No pude generar una respuesta. Inténtalo de nuevo.',
          provider: provider.name,
          toolCallsUsed,
        };
      }

      // Mantiene el mensaje del modelo (con sus tool calls) en el historial
      messages.push({
        role: 'assistant',
        content: response.content,
        toolCalls: response.toolCalls,
      });

      for (const toolCall of response.toolCalls) {
        toolCallsUsed.push(toolCall.name);

        try {
          let result: unknown;

          if (toolCall.name === 'create_project') {
            // Si la descripción es vaga, mejorarla antes de crear el proyecto (si está habilitado)
            if (AUTO_IMPROVE) {
              await this.maybeImproveProjectDescription(toolCall.arguments);
            }
            result = await this.toolExecutor.execute(toolCall.name, toolCall.arguments, userId);
          } else if (toolCall.name === 'improve_description') {
            // La mejora de descripciones no toca la BD: se genera con el LLM
            // y se devuelve al modelo para que la presente al usuario.
            const improved = await this.descriptionImprover.improve(
              toolCall.arguments.entityType,
              toolCall.arguments.name,
              toolCall.arguments.currentDescription
            );
            result = { success: true, improvedDescription: improved };
          } else {
            result = await this.toolExecutor.execute(toolCall.name, toolCall.arguments, userId);
          }

          messages.push({
            role: 'tool',
            toolCallId: toolCall.id,
            name: toolCall.name,
            content: JSON.stringify(result),
          });
        } catch (error) {
          messages.push({
            role: 'tool',
            toolCallId: toolCall.id,
            name: toolCall.name,
            content: JSON.stringify({
              error: error instanceof Error ? error.message : String(error),
            }),
          });
        }
      }
    }

    // Se alcanzó el límite de iteraciones o de tiempo sin respuesta final del modelo
    return {
      reply: 'He alcanzado el límite de operaciones para esta petición. ¿Puedo ayudarte con algo más?',
      provider: preferredProvider?.name ?? 'none',
      toolCallsUsed,
    };
  }

  // Mejora la descripción de un create_project si es vaga o no existe.
  // Si falla la mejora, continúa con la descripción original o vacía.
  private async maybeImproveProjectDescription(args: Record<string, any>): Promise<void> {
    const desc = args.description;
    if (desc && desc.trim().length >= MIN_DESCRIPTION_LENGTH) {
      return; // La descripción ya es detallada, se usa tal cual
    }

    try {
      const improved = await this.descriptionImprover.improve('project', args.name, desc);
      args.description = improved;
    } catch (error) {
      console.error('Error mejorando descripción:', error);
    }
  }
}
