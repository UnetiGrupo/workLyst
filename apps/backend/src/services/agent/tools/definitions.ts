import { ToolDefinition } from '../providers/types';

// Definiciones de tools del agente, expuestas al LLM.
export const agentTools: ToolDefinition[] = [
  {
    type: 'function',
    function: {
      name: 'resolve_user_name',
      description:
        'Busca un usuario por nombre o email para obtener su ID. Úsalo antes de asignar tareas cuando solo te dan un nombre.',
      parameters: {
        type: 'object',
        properties: {
          query: {
            type: 'string',
            description: 'Nombre o email a buscar'
          }
        },
        required: ['query']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'list_projects',
      description:
        'Lista los proyectos del usuario. Úsalo para encontrar un proyecto por su nombre antes de actualizarlo.',
      parameters: {
        type: 'object',
        properties: {
          status: {
            type: 'string',
            description: "Filtro por estado: 'active', 'finished' o 'all' (por defecto 'all')"
          }
        }
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'list_tasks',
      description:
        'Lista las tareas de un proyecto o de todos los proyectos del usuario. Úsalo para encontrar una tarea por su título antes de actualizarla.',
      parameters: {
        type: 'object',
        properties: {
          projectId: {
            type: 'string',
            description: 'ID del proyecto cuyas tareas se listarán (opcional; si se omite, lista todas)'
          },
          status: {
            type: 'string',
            description: "Filtro por estado: 'pending', 'in_progress', 'completed' o 'all' (por defecto 'all')"
          }
        }
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'create_task',
      description:
        'Crea una tarea dentro de un proyecto. Úsalo cuando el usuario diga "crea una tarea X asignada a Y" o similar.',
      parameters: {
        type: 'object',
        properties: {
          projectId: {
            type: 'string',
            description: 'ID del proyecto donde se creará la tarea'
          },
          title: {
            type: 'string',
            description: 'Título de la tarea'
          },
          description: {
            type: 'string',
            description: 'Descripción de la tarea (opcional)'
          },
          assignedTo: {
            type: 'string',
            description: 'ID del usuario al que se asignará la tarea (opcional)'
          },
          dueDate: {
            type: 'string',
            description: 'Fecha límite en formato ISO 8601 (opcional)'
          }
        },
        required: ['projectId', 'title']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'improve_description',
      description:
        'Mejora una descripción vaga de proyecto o tarea. Úsalo cuando el usuario pida "mejora la descripción" o cuando necesites expandir una descripción corta antes de crear o actualizar algo.',
      parameters: {
        type: 'object',
        properties: {
          entityType: {
            type: 'string',
            enum: ['project', 'task'],
            description: 'Tipo de entidad: project o task'
          },
          name: {
            type: 'string',
            description: 'Nombre del proyecto o tarea (para dar contexto)'
          },
          currentDescription: {
            type: 'string',
            description: 'Descripción actual (puede estar vacía o ser muy corta)'
          },
          entityId: {
            type: 'string',
            description: 'ID de la entidad si ya la conoces (opcional)'
          },
          context: {
            type: 'string',
            description: 'Contexto adicional que el usuario haya dado (opcional)'
          }
        },
        required: ['entityType', 'name']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'update_project',
      description:
        'Actualiza un proyecto existente. Úsalo después de mejorar una descripción.',
      parameters: {
        type: 'object',
        properties: {
          projectId: {
            type: 'string',
            description: 'ID del proyecto a actualizar'
          },
          name: {
            type: 'string',
            description: 'Nuevo nombre (opcional)'
          },
          description: {
            type: 'string',
            description: 'Nueva descripción (opcional)'
          },
          status: {
            type: 'string',
            enum: ['active', 'finished'],
            description: 'Nuevo estado (opcional)'
          }
        },
        required: ['projectId']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'update_task',
      description:
        'Actualiza una tarea existente. Úsalo después de mejorar una descripción.',
      parameters: {
        type: 'object',
        properties: {
          taskId: {
            type: 'string',
            description: 'ID de la tarea a actualizar'
          },
          title: {
            type: 'string',
            description: 'Nuevo título (opcional)'
          },
          description: {
            type: 'string',
            description: 'Nueva descripción (opcional)'
          },
          status: {
            type: 'string',
            description: 'Nuevo estado/status_id (opcional)'
          },
          assignedTo: {
            type: 'string',
            description: 'Nuevo usuario asignado (opcional)'
          },
          dueDate: {
            type: 'string',
            description: 'Nueva fecha límite (opcional)'
          }
        },
        required: ['taskId']
      }
    }
  }
];
