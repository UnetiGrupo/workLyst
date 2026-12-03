import {
  buscarUsuarios,
  buscarUsuarioPorId,
  obtenerTodosLosUsuarios
} from '../models/userModel';
import { crearTarea, obtenerTareaPorId } from '../models/taskModel';
import { obtenerProyectosUsuario } from '../models/projectModel';

// Ejecuta las tool calls que el LLM solicita, en nombre del usuario autenticado.
export class ToolExecutor {
  async execute(
    userId: string,
    toolName: string,
    args: Record<string, any>
  ): Promise<unknown> {
    switch (toolName) {
      case 'resolve_user_name':
        return await this.resolveUserName(args as { query: string });

      case 'create_task':
        return await this.createTask(
          userId,
          args as {
            projectId: string;
            title: string;
            description?: string;
            assignedTo?: string;
            dueDate?: string;
          }
        );

      default:
        return { error: `Tool desconocida: ${toolName}` };
    }
  }

  // Busca usuarios por nombre o email y devuelve candidatos con su ID.
  private async resolveUserName(args: { query: string }) {
    const query = args.query.trim();

    if (!query) {
      return { error: 'Query vacía' };
    }

    // Primero intentar la búsqueda indexada por nombre
    const users = await buscarUsuarios({ nombre: query });

    if (users.length === 0) {
      // Fallback: búsqueda flexible por inclusión en nombre o email
      const allUsers = await obtenerTodosLosUsuarios();
      const lowerQuery = query.toLowerCase();
      const filtered = allUsers.filter(
        (u) =>
          u.usuario.toLowerCase().includes(lowerQuery) ||
          u.email.toLowerCase().includes(lowerQuery)
      );

      if (filtered.length === 0) {
        return {
          found: false,
          message: `No se encontró ningún usuario con "${query}"`,
          candidates: []
        };
      }

      return {
        found: true,
        count: filtered.length,
        candidates: filtered.map((u) => ({
          id: u.id,
          name: u.usuario,
          email: u.email
        }))
      };
    }

    return {
      found: true,
      count: users.length,
      candidates: users.map((u) => ({
        id: u.id,
        name: u.usuario, // El modelo usa 'usuario' en la interfaz
        email: u.email
      }))
    };
  }

  // Crea una tarea en un proyecto del usuario, opcionalmente asignada a alguien.
  private async createTask(
    userId: string,
    args: {
      projectId: string;
      title: string;
      description?: string;
      assignedTo?: string;
      dueDate?: string;
    }
  ) {
    // Validar que el usuario tenga acceso al proyecto
    const userProjects = await obtenerProyectosUsuario(userId);
    const hasAccess = userProjects.some((p) => p.id === args.projectId);

    if (!hasAccess) {
      return {
        error: 'access_denied',
        message: 'No tienes acceso a este proyecto'
      };
    }

    // Si se especifica assignedTo, la FK de la BD validará que el usuario exista
    // (el nombre ya se resolvió a ID con resolve_user_name antes).

    // Crear la tarea
    const task = await crearTarea({
      project_id: args.projectId,
      title: args.title,
      description: args.description,
      assigned_to: args.assignedTo,
      due_date: args.dueDate
    });

    // Obtener la tarea creada con su estado resuelto
    const createdTask = await obtenerTareaPorId(task.id);

    if (!createdTask) {
      return {
        error: 'not_found',
        message: 'La tarea se creó pero no se pudo recuperar su información'
      };
    }

    // Resolver el nombre del usuario asignado (la query por ID no lo trae)
    let assignedToName: string | null = null;
    if (createdTask.assigned_to) {
      const assignee = await buscarUsuarioPorId(createdTask.assigned_to);
      assignedToName = assignee ? assignee.usuario : null;
    }

    return {
      success: true,
      task: {
        id: createdTask.id,
        title: createdTask.title,
        description: createdTask.description,
        project_id: createdTask.project_id,
        assigned_to: createdTask.assigned_to,
        assigned_to_name: assignedToName,
        status: createdTask.status_name,
        due_date: createdTask.due_date
      },
      message: `Tarea "${args.title}" creada exitosamente`
    };
  }
}
