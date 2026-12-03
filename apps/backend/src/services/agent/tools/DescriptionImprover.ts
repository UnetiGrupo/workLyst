import { ProviderRotator } from '../providers/ProviderRotator';
import { Message } from '../providers/types';

// Longitud mínima para considerar una descripción como detallada (no vaga)
export const MIN_DESCRIPTION_LENGTH = 20;

// Servicio que usa el LLM para mejorar descripciones vagas de proyectos y tareas.
// Reutilizable por otras historias de usuario (HU-05).
export class DescriptionImprover {
  private rotator: ProviderRotator;

  constructor() {
    this.rotator = new ProviderRotator();
  }

  // Genera una versión mejorada de la descripción usando el LLM.
  async improve(
    entityType: 'project' | 'task',
    name: string,
    currentDescription?: string
  ): Promise<string> {
    const prompt = this.buildPrompt(entityType, name, currentDescription);

    const messages: Message[] = [
      {
        role: 'system',
        content: `Eres un asistente que mejora descripciones de proyectos y tareas.
Genera descripciones profesionales, claras y concisas en español (2-4 oraciones).
No inventes funcionalidades que no existan; solo expande y profesionaliza el texto.
Responde SOLO con la descripción mejorada, sin explicaciones adicionales.`,
      },
      {
        role: 'user',
        content: prompt,
      },
    ];

    // Sin tools, solo texto
    const { response } = await this.rotator.chat(messages);

    return response.content?.trim() || currentDescription || '';
  }

  // Construye el prompt según la longitud de la descripción actual.
  private buildPrompt(
    entityType: 'project' | 'task',
    name: string,
    currentDescription?: string
  ): string {
    const entityLabel = entityType === 'project' ? 'proyecto' : 'tarea';

    if (!currentDescription || currentDescription.trim().length < MIN_DESCRIPTION_LENGTH) {
      return `Genera una descripción profesional para el ${entityLabel} "${name}".
La descripción actual es muy corta o inexistente.
Escribe 2-4 oraciones que describan el propósito y alcance del ${entityLabel}.`;
    }

    return `Mejora esta descripción del ${entityLabel} "${name}":

"${currentDescription}"

Hazla más profesional y detallada (2-4 oraciones), manteniendo la idea original.`;
  }
}
