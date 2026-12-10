import { ToolDefinition } from '../providers/types';

// Definiciones de tools del agente, expuestas al LLM.
export const agentTools: ToolDefinition[] = [
  // HU-02: Consultas
  {
    type: 'function',
    function: {
      name: 'list_projects',
      description: 'Lista los proyectos del usuario autenticado. Úsalo cuando pregunte "qué proyectos tengo" o similar.',
      parameters: {
        type: 'object',
        properties: {
          status: {
            type: 'string',
            enum: ['active', 'finished', 'all'],
            description: 'Filtrar por estado del proyecto. Default: all'
          }
        },
        required: []
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'list_tasks',
      description: 'Lista las tareas de un proyecto específico o del usuario. Úsalo cuando pregunte "qué tareas tengo" o "tareas del proyecto X".',
      parameters: {
        type: 'object',
        properties: {
          projectId: {
            type: 'string',
            description: 'ID del proyecto específico (opcional). Si no se proporciona, lista tareas de todos los proyectos del usuario.'
          },
          status: {
            type: 'string',
            enum: ['pending', 'in_progress', 'completed', 'all'],
            description: 'Filtrar por estado de la tarea. Default: all'
          }
        },
        required: []
      }
    }
  },
  // HU-03: Crear proyectos
  {
    type: 'function',
    function: {
      name: 'create_project',
      description: 'Crea un nuevo proyecto. Úsalo cuando el usuario diga "crea un proyecto llamado X" o similar. Si la descripción es vaga o corta, el agente la mejorará automáticamente antes de crear. También puede agregar miembros si se proporcionan sus IDs, o vincularlo a un grupo existente (lo que agrega a todos los integrantes del grupo como miembros).',
      parameters: {
        type: 'object',
        properties: {
          name: { type: 'string', description: 'Nombre del proyecto' },
          description: { type: 'string', description: 'Descripción del proyecto. Si es vaga (menos de 20 caracteres) o no se proporciona, el agente la mejorará automáticamente.' },
          memberIds: { type: 'array', items: { type: 'string' }, description: 'Lista de IDs de usuarios a agregar como miembros (opcional). El creador se agrega automáticamente como owner.' },
          groupId: { type: 'string', description: 'ID de un grupo existente para vincular el proyecto y agregar a todos sus integrantes como miembros (alternativa a groupName).' },
          groupName: { type: 'string', description: 'Nombre de un grupo existente para vincular el proyecto y agregar a todos sus integrantes como miembros (alternativa a groupId; el servidor lo resuelve a ID).' }
        },
        required: ['name']
      }
    }
  },
  // HU-04: Resolver usuario y crear tareas
  {
    type: 'function',
    function: {
      name: 'resolve_user_name',
      description: 'Busca un usuario por nombre o email para obtener su ID. Úsalo antes de asignar tareas cuando solo te dan un nombre.',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'Nombre o email a buscar' }
        },
        required: ['query']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'create_task',
      description: 'Crea una tarea dentro de un proyecto. Úsalo cuando el usuario diga "crea una tarea X asignada a Y" o similar. NO hace falta resolver nombres antes: puedes identificar el proyecto por projectName y el asignado por assigneeName (nombres en español tal como los dijo el usuario) y el servidor los resuelve a IDs.',
      parameters: {
        type: 'object',
        properties: {
          projectId: { type: 'string', description: 'ID del proyecto donde se creará la tarea (alternativa a projectName)' },
          projectName: { type: 'string', description: 'Nombre del proyecto donde se creará la tarea, tal como lo nombró el usuario (alternativa a projectId; el servidor lo resuelve a ID)' },
          title: { type: 'string', description: 'Título de la tarea' },
          description: { type: 'string', description: 'Descripción de la tarea (opcional)' },
          assignedTo: { type: 'string', description: 'ID del usuario al que se asignará la tarea (alternativa a assigneeName)' },
          assigneeName: { type: 'string', description: 'Nombre del usuario al que se asignará la tarea, tal como lo nombró el usuario (alternativa a assignedTo; el servidor lo resuelve a ID)' },
          dueDate: { type: 'string', description: 'Fecha límite en formato ISO 8601 (opcional)' }
        },
        required: ['title']
      }
    }
  },
  // HU-04: Creación de tareas en batch
  {
    type: 'function',
    function: {
      name: 'create_tasks_batch',
      description: 'Crea múltiples tareas de una vez en el mismo proyecto. Útil cuando el usuario pide crear varias tareas. Todas las tareas se crean en el mismo proyecto y con el mismo asignado.',
      parameters: {
        type: 'object',
        properties: {
          projectId: {
            type: 'string',
            description: 'ID del proyecto donde se crearán las tareas (alternativa a projectName)'
          },
          projectName: {
            type: 'string',
            description: 'Nombre del proyecto donde se crearán las tareas (se resuelve automáticamente a projectId; alternativa a projectId)'
          },
          assignedTo: {
            type: 'string',
            description: 'Nombre del usuario asignado a todas las tareas (se resuelve automáticamente a userId; opcional)'
          },
          tasks: {
            type: 'array',
            description: 'Array de tareas a crear',
            items: {
              type: 'object',
              properties: {
                title: {
                  type: 'string',
                  description: 'Título de la tarea'
                },
                description: {
                  type: 'string',
                  description: 'Descripción opcional de la tarea'
                }
              },
              required: ['title']
            }
          }
        },
        required: ['tasks']
      }
    }
  },
  // HU-05: Mejora de descripciones y actualización de entidades.
  // NOTA (auditoría spec 002): improve_description ya NO es una tool del LLM.
  // Se ejecuta como paso posterior determinista en AgentService cuando el
  // usuario pide "mejora la descripción de X": no consume iteraciones del loop
  // ni aparece en el catálogo que se envía al modelo.
  {
    type: 'function',
    function: {
      name: 'update_project',
      description: 'Actualiza un proyecto existente (nombre, descripción o estado). Úsalo cuando el usuario acepte aplicar una propuesta de descripción (ej: "sí, aplícala").',
      parameters: {
        type: 'object',
        properties: {
          projectId: { type: 'string', description: 'ID del proyecto a actualizar' },
          name: { type: 'string', description: 'Nuevo nombre (opcional)' },
          description: { type: 'string', description: 'Nueva descripción (opcional)' },
          status: { type: 'string', enum: ['active', 'finished'], description: 'Nuevo estado (opcional)' }
        },
        required: ['projectId']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'update_task',
      description: 'Actualiza una tarea existente (título, descripción, estado, asignado o fecha). Úsalo cuando el usuario acepte aplicar una propuesta de descripción de tarea.',
      parameters: {
        type: 'object',
        properties: {
          taskId: { type: 'string', description: 'ID de la tarea a actualizar' },
          title: { type: 'string', description: 'Nuevo título (opcional)' },
          description: { type: 'string', description: 'Nueva descripción (opcional)' },
          status: { type: 'string', description: 'Nuevo estado/status_id (opcional)' },
          assignedTo: { type: 'string', description: 'Nuevo usuario asignado (opcional)' },
          dueDate: { type: 'string', description: 'Nueva fecha límite (opcional)' }
        },
        required: ['taskId']
      }
    }
  },
  // Gestión de miembros de proyectos
  {
    type: 'function',
    function: {
      name: 'add_project_member',
      description: 'Agrega un miembro a un proyecto existente. Úsalo cuando el usuario diga "agrega a X al proyecto Y" o similar. Debes tener acceso al proyecto y el usuario a agregar debe existir.',
      parameters: {
        type: 'object',
        properties: {
          projectId: { type: 'string', description: 'ID del proyecto al que se agregará el miembro' },
          userId: { type: 'string', description: 'ID del usuario a agregar como miembro' }
        },
        required: ['projectId', 'userId']
      }
    }
  },
  // Gestión de grupos
  {
    type: 'function',
    function: {
      name: 'list_groups',
      description: 'Lista todos los grupos del usuario autenticado (donde es owner o miembro). Úsalo cuando pregunte "qué grupos tengo" o similar.',
      parameters: {
        type: 'object',
        properties: {},
        required: []
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'create_group',
      description: 'Crea un nuevo grupo de colaboración. Úsalo cuando el usuario diga "crea un grupo llamado X con Juan y María" o similar. Puedes proporcionar los miembros por nombre (memberNames) o por ID (memberIds); el servidor resuelve los nombres a IDs automáticamente.',
      parameters: {
        type: 'object',
        properties: {
          name: { type: 'string', description: 'Nombre del grupo' },
          description: { type: 'string', description: 'Descripción del grupo (opcional)' },
          memberIds: { type: 'array', items: { type: 'string' }, description: 'Lista de IDs de usuarios a agregar como miembros (opcional). El creador se agrega automáticamente.' },
          memberNames: { type: 'array', items: { type: 'string' }, description: 'Lista de nombres de usuarios a agregar como miembros (opcional). El servidor resuelve cada nombre a su ID automáticamente.' }
        },
        required: ['name']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'update_group',
      description: 'Actualiza un grupo existente (nombre o descripción). Úsalo cuando el usuario diga "renombra el grupo X a Y" o "cambia la descripción del grupo X" o similar. Solo el owner del grupo puede editarlo.',
      parameters: {
        type: 'object',
        properties: {
          groupId: { type: 'string', description: 'ID del grupo a actualizar (alternativa a groupName)' },
          groupName: { type: 'string', description: 'Nombre del grupo a actualizar (alternativa a groupId; el servidor lo resuelve a ID)' },
          name: { type: 'string', description: 'Nuevo nombre del grupo (opcional)' },
          description: { type: 'string', description: 'Nueva descripción del grupo (opcional)' }
        },
        required: []
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'delete_group',
      description: 'Elimina un grupo (eliminación lógica). Úsalo cuando el usuario diga "elimina el grupo X" o similar. Solo el owner del grupo puede eliminarlo.',
      parameters: {
        type: 'object',
        properties: {
          groupId: { type: 'string', description: 'ID del grupo a eliminar (alternativa a groupName)' },
          groupName: { type: 'string', description: 'Nombre del grupo a eliminar (alternativa a groupId; el servidor lo resuelve a ID)' }
        },
        required: []
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'add_group_members',
      description: 'Agrega uno o más miembros a un grupo existente. Úsalo cuando el usuario diga "agrega a Juan al grupo X" o similar. Solo el owner del grupo puede agregar miembros.',
      parameters: {
        type: 'object',
        properties: {
          groupId: { type: 'string', description: 'ID del grupo al que se agregarán miembros (alternativa a groupName)' },
          groupName: { type: 'string', description: 'Nombre del grupo al que se agregarán miembros (alternativa a groupId; el servidor lo resuelve a ID)' },
          userIds: { type: 'array', items: { type: 'string' }, description: 'Lista de IDs de usuarios a agregar (opcional)' },
          userNames: { type: 'array', items: { type: 'string' }, description: 'Lista de nombres de usuarios a agregar (opcional). El servidor resuelve cada nombre a su ID.' }
        },
        required: []
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'remove_group_member',
      description: 'Elimina un miembro de un grupo. Úsalo cuando el usuario diga "quita a Juan del grupo X" o similar. Solo el owner del grupo puede quitar miembros.',
      parameters: {
        type: 'object',
        properties: {
          groupId: { type: 'string', description: 'ID del grupo del que se quitará el miembro (alternativa a groupName)' },
          groupName: { type: 'string', description: 'Nombre del grupo del que se quitará el miembro (alternativa a groupId; el servidor lo resuelve a ID)' },
          userId: { type: 'string', description: 'ID del usuario a quitar (alternativa a userName)' },
          userName: { type: 'string', description: 'Nombre del usuario a quitar (alternativa a userId; el servidor lo resuelve a ID)' }
        },
        required: []
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'list_group_members',
      description: 'Lista los miembros de un grupo específico. Úsalo cuando el usuario pregunte "quiénes están en el grupo X" o "quiénes son los integrantes del grupo Y".',
      parameters: {
        type: 'object',
        properties: {
          groupId: { type: 'string', description: 'ID del grupo (alternativa a groupName)' },
          groupName: { type: 'string', description: 'Nombre del grupo (alternativa a groupId; el servidor lo resuelve a ID)' }
        },
        required: []
      }
    }
  }
];
