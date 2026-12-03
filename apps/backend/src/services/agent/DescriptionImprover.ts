import { ProviderRotator } from './providers/ProviderRotator';
import { Message } from './providers/types';

// Servicio que mejora descripciones vagas de proyectos y tareas usando el LLM.
// Genera entre 2 y 4 oraciones, en español, profesional, sin inventar funcionalidades.
export class DescriptionImprover {
  private rotator: ProviderRotator;

  constructor() {
    this.rotator = new ProviderRotator();
  }

  // Mejora (o genera desde cero) una descripción a partir del nombre de la entidad.
  async improve(
    entityType: 'project' | 'task',
    name: string,
    currentDescription?: string
  ): Promise<string> {
    const entityLabel = entityType === 'project' ? 'proyecto' : 'tarea';

    const messages: Message[] = [
      {
        role: 'system',
        content: `Eres un redactor técnico para WorkLyst, un gestor de proyectos y tareas. Tu única tarea es mejorar descripciones de ${entityLabel}s.
Reglas:
- Escribe entre 2 y 4 oraciones, en español, con tono profesional y claro.
- NO inventes funcionalidades, alcances ni detalles que no se mencionen; solo expande y profesionaliza lo que ya está.
- Si la descripción está vacía, genera una breve a partir del nombre, sin inventar detalles específicos.
- Responde ÚNICAMENTE con la descripción mejorada, sin comillas, sin explicaciones ni prefijos.`,
      },
      {
        role: 'user',
        content: `Tipo de entidad: ${entityLabel}
Nombre: ${name}
Descripción actual: ${currentDescription?.trim() || '(vacía)'}`,
      },
    ];

    const maxAttempts = 3;

    for (let i = 0; i < maxAttempts; i++) {
      const provider = await this.rotator.getNext();
      try {
        const response = await provider.chat(messages);
        if (response.content && response.content.trim()) {
          return response.content.trim();
        }
      } catch (error) {
        this.rotator.recordFailure(provider.name);
        console.error(`DescriptionImprover: error con ${provider.name}:`, error);
      }
    }

    throw new Error('No se pudo generar una descripción mejorada');
  }
}
