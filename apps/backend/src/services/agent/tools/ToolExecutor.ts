import {
  crearProyecto,
  obtenerProyectoPorId,
  actualizarProyecto,
  agregarMiembro,
} from '../../../models/projectModel';
import {
  crearTarea,
  obtenerTareaPorId,
  obtenerTareasPorProyecto,
  actualizarTarea,
} from '../../../models/taskModel';
import {
  buscarUsuarioPorId,
  obtenerTodosLosUsuarios,
} from '../../../models/userModel';
import { buscarRolPorNombre } from '../../../models/roleModel';
import { ToolCache } from './ToolCache';

// Argumentos de la tool create_project
interface CreateProjectArgs {
  name: string;
  description?: string;
  memberIds?: string[];
}

// Ejecuta las tool calls que el LLM solicita, en nombre del usuario autenticado.
// Todas las herramientas operan exclusivamente sobre datos del userId autenticado:
// el agente nunca puede consultar ni modificar datos de otro usuario.
export class ToolExecutor {
  // Caché de consultas de lectura por usuario (HU-04): proyectos y búsqueda de
  // usuarios con TTL (AGENT_CACHE_TTL_MS); se invalida tras cada escritura.
  private cache: ToolCache;

  constructor(cache?: ToolCache) {
    this.cache = cache ?? new ToolCache();
  }

  async execute(toolName: string, args: Record<string, any>, userId: string): Promise<unknown> {
    switch (toolName) {
      // HU-02: Consultas
      case 'list_projects':
        return await this.listProjects(userId, args as { status?: string });

      case 'list_tasks':
        return await this.listTasks(userId, args as { projectId?: string; status?: string });

      // HU-03: Crear proyectos
      case 'create_project':
        return await this.createProject(userId, args as CreateProjectArgs);

      // HU-04: Resolver usuario y crear tareas
      case 'resolve_user_name':
        return await this.resolveUserName(args as { query: string }, userId);

      case 'create_task':
        return await this.createTask(
          userId,
          args as {
            projectId?: string;
            projectName?: string;
            title: string;
            description?: string;
            assignedTo?: string;
            assigneeName?: string;
            dueDate?: string;
          }
        );

      // Creación de tareas en batch (mismo proyecto y mismo asignado)
      case 'create_tasks_batch':
        return await this.executeCreateTasksBatch(
          userId,
          args as {
            projectId?: string;
            projectName?: string;
            assignedTo?: string;
            tasks: Array<{ title: string; description?: string }>;
          }
        );

      // HU-05: Mejora de descripciones (paso posterior determinista en
      // AgentService) y actualización de entidades. improve_description ya NO
      // es una tool del LLM: se elimina de definitions.ts y su lógica vive en
      // DescriptionImprover, invocado directamente por AgentService.
      case 'update_project':
        return await this.updateProject(userId, args as {
          projectId: string;
          name?: string;
          description?: string;
          status?: string;
        });

      case 'update_task':
        return await this.updateTask(userId, args as {
          taskId: string;
          title?: string;
          description?: string;
          status?: string;
          assignedTo?: string;
          dueDate?: string;
        });

      // Gestión de miembros de proyectos
      case 'add_project_member':
        return await this.addProjectMember(userId, args as {
          projectId: string;
          userId: string;
        });

      default:
        throw new Error(`Tool desconocida: ${toolName}`);
    }
  }

  // Lista los proyectos del usuario, opcionalmente filtrados por estado.
  // Usa el ToolCache: llamadas repetidas dentro del TTL no tocan la BD.
  private async listProjects(userId: string, args: { status?: string }) {
    const projects = await this.cache.getProjects(userId);

    // Filtrar por status si se especifica algo distinto de 'all'
    if (args.status && args.status !== 'all') {
      return projects.filter((p) => p.status === args.status);
    }

    // Formatear respuesta solo con los campos relevantes para el LLM
    return projects.map((p) => ({
      id: p.id,
      name: p.name,
      description: p.description,
      status: p.status,
      owner_name: p.owner_name,
      role: p.role,
      created_at: p.created_at,
    }));
  }

  // Lista las tareas de un proyecto (validando acceso) o de todos los
  // proyectos del usuario, opcionalmente filtradas por estado.
  private async listTasks(
    userId: string,
    args: { projectId?: string; status?: string }
  ) {
    // Si se especifica projectId, validar que el usuario tenga acceso
    if (args.projectId) {
      const userProjects = await this.cache.getProjects(userId);
      const hasAccess = userProjects.some((p) => p.id === args.projectId);
      if (!hasAccess) {
        throw new Error('No tienes acceso a este proyecto');
      }
      return await this.filterTasksByStatus(
        await obtenerTareasPorProyecto(args.projectId),
        args.status
      );
    }

    // Si no, listar tareas de todos los proyectos del usuario
    const projects = await this.cache.getProjects(userId);
    const allTasks: any[] = [];

    for (const project of projects) {
      const tasks = await obtenerTareasPorProyecto(project.id);
      allTasks.push(...tasks.map((t) => ({ ...t, project_name: project.name })));
    }

    return this.filterTasksByStatus(allTasks, args.status);
  }

  // Filtra tareas por la key del estatus ('pending', 'in_progress', 'completed').
  private filterTasksByStatus(tasks: any[], status?: string) {
    if (status && status !== 'all') {
      return tasks.filter((t) => {
        const statusKey = t.status_key || t.status_name?.toLowerCase();
        return statusKey?.includes(status);
      });
    }
    return tasks;
  }

  // Crea un proyecto para el usuario autenticado, evitando duplicados por nombre.
  private async createProject(userId: string, args: CreateProjectArgs) {
    const name = args.name?.trim();
    if (!name) {
      return {
        error: 'missing_name',
        message: 'El nombre del proyecto es obligatorio',
      };
    }

    // Verificar si ya existe un proyecto con ese nombre (comparación sin
    // mayúsculas/minúsculas). Vía ToolCache: sin ida y vuelta extra a la BD
    // cuando la lista ya está cacheada (HU-04).
    const existingProjects = await this.cache.getProjects(userId);
    const existing = existingProjects.find(
      (p: { name: string }) => p.name.toLowerCase() === name.toLowerCase()
    );

    if (existing) {
      return {
        error: 'project_exists',
        message: `Ya existe un proyecto llamado "${name}"`,
        existingProject: {
          id: existing.id,
          name: existing.name,
          status: existing.status,
        },
      };
    }

    // Obtener el rol "owner" para registrar al usuario como miembro del proyecto
    const ownerRole = await buscarRolPorNombre('owner');
    if (!ownerRole) {
      throw new Error('Rol "owner" no encontrado en la base de datos');
    }

    // Crear el proyecto (agrega al owner como miembro automáticamente)
    const project = await crearProyecto(
      {
        name,
        description: args.description || '',
        owner_id: userId,
      },
      ownerRole.id
    );

    // Agregar miembros adicionales si se proporcionaron
    const addedMembers: Array<{ id: string; name: string }> = [];
    if (args.memberIds && args.memberIds.length > 0) {
      // Obtener el rol "member" para los miembros adicionales
      const memberRole = await buscarRolPorNombre('member');
      if (!memberRole) {
        throw new Error('Rol "member" no encontrado en la base de datos');
      }

      for (const memberId of args.memberIds) {
        // Verificar que el usuario exista
        const user = await buscarUsuarioPorId(memberId);
        if (user) {
          // No agregar al owner (ya está agregado)
          if (memberId !== userId) {
            try {
              await agregarMiembro(project.id, memberId, memberRole.id);
              addedMembers.push({ id: user.id, name: user.usuario });
            } catch (error) {
              // Si falla, continuar con el siguiente miembro
              console.error(`Error al agregar miembro ${memberId}:`, error);
            }
          }
        }
      }
    }

    // La lista de proyectos del usuario cambió: invalida el caché para que la
    // próxima consulta (y el chequeo de duplicados) vean los datos nuevos.
    this.cache.invalidate(userId);

    return {
      success: true,
      project: {
        id: project.id,
        name: project.name,
        description: project.description,
        status: project.status,
      },
      addedMembers: addedMembers.length > 0 ? addedMembers : undefined,
      message: `Proyecto "${project.name}" creado exitosamente${
        addedMembers.length > 0
          ? ` con ${addedMembers.length} miembro${addedMembers.length > 1 ? 's' : ''} adicional${addedMembers.length > 1 ? 'es' : ''}`
          : ''
      }`,
    };
  }

  // Busca usuarios por nombre o email y devuelve candidatos con su ID.
  // Usa el ToolCache: la búsqueda repetida del mismo nombre dentro del TTL
  // no repite la query (HU-04).
  private async resolveUserName(args: { query: string }, userId: string) {
    const query = args.query?.trim();

    if (!query) {
      return { error: 'Query vacía' };
    }

    // Primero intentar la búsqueda indexada por nombre (cacheada)
    const users = await this.cache.getUsers(query, userId);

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
          candidates: [],
        };
      }

      return {
        found: true,
        count: filtered.length,
        candidates: filtered.map((u) => ({
          id: u.id,
          name: u.usuario,
          email: u.email,
        })),
      };
    }

    return {
      found: true,
      count: users.length,
      candidates: users.map((u) => ({
        id: u.id,
        name: u.usuario,
        email: u.email,
      })),
    };
  }

  // Resuelve un nombre de proyecto a ID contra los proyectos del usuario
  // (comparación exacta, sin mayúsculas/minúsculas). Con exactamente 1 match
  // devuelve el ID; con 0 o varios, un error con los candidatos para el modelo.
  private async resolveProjectByName(
    userId: string,
    projectName: string
  ): Promise<{ ok: true; projectId: string } | { ok: false; error: Record<string, unknown> }> {
    const projects = await this.cache.getProjects(userId);
    const name = projectName.trim().toLowerCase();
    const matches = projects.filter((p: { name: string }) => p.name.toLowerCase() === name);

    if (matches.length === 1) {
      return { ok: true, projectId: matches[0].id };
    }

    if (matches.length === 0) {
      return {
        ok: false,
        error: {
          error: 'project_not_found',
          message: `No existe un proyecto llamado "${projectName.trim()}" entre tus proyectos`,
          availableProjects: projects.map((p: { id: string; name: string }) => ({
            id: p.id,
            name: p.name,
          })),
        },
      };
    }

    return {
      ok: false,
      error: {
        error: 'ambiguous_project_name',
        message: `Tienes ${matches.length} proyectos llamados "${projectName.trim()}"`,
        candidates: matches.map((p: { id: string; name: string }) => ({
          id: p.id,
          name: p.name,
        })),
      },
    };
  }

  // Resuelve un nombre de usuario asignado a ID vía buscarUsuarios (cacheada).
  // Prioriza el match exacto de nombre; con exactamente 1 candidato devuelve el
  // ID; con 0 o varios, un error con los candidatos para el modelo.
  private async resolveAssigneeByName(
    userId: string,
    assigneeName: string
  ): Promise<{ ok: true; userId: string } | { ok: false; error: Record<string, unknown> }> {
    const name = assigneeName.trim();
    const users = await this.cache.getUsers(name, userId);

    // Si la búsqueda por LIKE devuelve varios, el match exacto de nombre desambigua.
    const exact = users.filter(
      (u: { usuario: string }) => u.usuario.toLowerCase() === name.toLowerCase()
    );
    const candidates = exact.length > 0 ? exact : users;

    if (candidates.length === 1) {
      return { ok: true, userId: candidates[0].id };
    }

    if (candidates.length === 0) {
      return {
        ok: false,
        error: {
          error: 'user_not_found',
          message: `No se encontró ningún usuario llamado "${name}"`,
          candidates: [],
        },
      };
    }

    return {
      ok: false,
      error: {
        error: 'ambiguous_assignee_name',
        message: `Hay ${candidates.length} usuarios que coinciden con "${name}"`,
        candidates: candidates.map((u: { id: string; usuario: string; email: string }) => ({
          id: u.id,
          name: u.usuario,
          email: u.email,
        })),
      },
    };
  }

  // Crea una tarea en un proyecto del usuario, opcionalmente asignada a alguien.
  // Acepta el proyecto por ID (projectId) o por NOMBRE (projectName), y el
  // asignado por ID (assignedTo) o por NOMBRE (assigneeName): el servidor resuelve
  // los nombres a IDs (HU-04) para ahorrar idas y vueltas del modelo con
  // resolve_user_name. Si hay 0 o varios candidatos, devuelve el error con los
  // candidatos al modelo en la misma iteración.
  private async createTask(
    userId: string,
    args: {
      projectId?: string;
      projectName?: string;
      title: string;
      description?: string;
      assignedTo?: string;
      assigneeName?: string;
      dueDate?: string;
    }
  ) {
    // Resolución de nombres → IDs. Si hacen falta ambos, en paralelo.
    const needsProjectResolution = !args.projectId && !!args.projectName;
    const needsAssigneeResolution = !args.assignedTo && !!args.assigneeName;

    const [projectResolution, assigneeResolution] = await Promise.all([
      needsProjectResolution
        ? this.resolveProjectByName(userId, args.projectName!)
        : Promise.resolve(null),
      needsAssigneeResolution
        ? this.resolveAssigneeByName(userId, args.assigneeName!)
        : Promise.resolve(null),
    ]);

    if (projectResolution && !projectResolution.ok) {
      return projectResolution.error;
    }
    if (assigneeResolution && !assigneeResolution.ok) {
      return assigneeResolution.error;
    }

    const projectId =
      args.projectId ??
      (projectResolution && projectResolution.ok ? projectResolution.projectId : undefined);
    const assignedTo =
      args.assignedTo ??
      (assigneeResolution && assigneeResolution.ok ? assigneeResolution.userId : undefined);

    if (!projectId) {
      return {
        error: 'missing_project',
        message: 'Falta el proyecto: indica projectId o projectName',
      };
    }

    // Validar que el usuario tenga acceso al proyecto
    const userProjects = await this.cache.getProjects(userId);
    const hasAccess = userProjects.some((p) => p.id === projectId);

    if (!hasAccess) {
      return {
        error: 'access_denied',
        message: 'No tienes acceso a este proyecto',
      };
    }

    // Crear la tarea (el nombre del asignado ya se resolvió a ID aquí arriba)
    const task = await crearTarea({
      project_id: projectId,
      title: args.title,
      description: args.description,
      assigned_to: assignedTo,
      due_date: args.dueDate,
    });

    // Obtener la tarea creada con su estado resuelto
    const createdTask = await obtenerTareaPorId(task.id);

    if (!createdTask) {
      return {
        error: 'not_found',
        message: 'La tarea se creó pero no se pudo recuperar su información',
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
        due_date: createdTask.due_date,
      },
      message: `Tarea "${args.title}" creada exitosamente`,
    };
  }

  // Crea múltiples tareas de una vez en el mismo proyecto (modo batch). Todas
  // comparten proyecto y asignado: los nombres se resuelven a IDs una sola vez
  // y las tareas se crean en paralelo con Promise.all(). Si una tarea falla,
  // las demás se crean igual; la respuesta reporta cuántas se crearon y los
  // errores (si los hay) para que el modelo los comunique al usuario.
  private async executeCreateTasksBatch(
    userId: string,
    args: {
      projectId?: string;
      projectName?: string;
      assignedTo?: string;
      tasks: Array<{ title: string; description?: string }>;
    }
  ): Promise<{ created: number; tasks: any[]; errors?: string[] }> {
    // 1. Resolución de nombres a IDs (una sola vez para todo el batch).
    const needsProjectResolution = !args.projectId && !!args.projectName;
    const needsAssigneeResolution = !!args.assignedTo;

    const [projectResolution, assigneeResolution] = await Promise.all([
      needsProjectResolution
        ? this.resolveProjectByName(userId, args.projectName!)
        : Promise.resolve(null),
      needsAssigneeResolution
        ? this.resolveAssigneeByName(userId, args.assignedTo!)
        : Promise.resolve(null),
    ]);

    if (projectResolution && !projectResolution.ok) {
      const message = 'message' in projectResolution.error
        ? String(projectResolution.error.message)
        : 'Proyecto no encontrado';
      return { created: 0, tasks: [], errors: [message] };
    }
    if (assigneeResolution && !assigneeResolution.ok) {
      const message = 'message' in assigneeResolution.error
        ? String(assigneeResolution.error.message)
        : 'Usuario asignado no encontrado';
      return { created: 0, tasks: [], errors: [message] };
    }

    const resolvedProjectId =
      args.projectId ??
      (projectResolution && projectResolution.ok ? projectResolution.projectId : undefined);
    const resolvedUserId =
      assigneeResolution && assigneeResolution.ok ? assigneeResolution.userId : undefined;

    if (!resolvedProjectId) {
      return {
        created: 0,
        tasks: [],
        errors: ['Falta el proyecto: indica projectId o projectName'],
      };
    }

    // 2. Crear todas las tareas en paralelo vía create_task (reutiliza la
    // validación de acceso y la creación individual). Un fallo en una tarea
    // no corta las demás: se captura y se reporta como error individual.
    const createPromises = args.tasks.map(async (task) => {
      try {
        return await this.execute('create_task', {
          projectId: resolvedProjectId,
          assignedTo: resolvedUserId,
          title: task.title,
          description: task.description,
        }, userId);
      } catch (error) {
        return { error: error instanceof Error ? error.message : String(error) };
      }
    });

    const results = await Promise.all(createPromises);

    // 3. Separar éxitos y errores. create_task devuelve error como objeto
    // { error, message } (no lanza), así que también se detecta por forma.
    const createdTasks = results.filter(
      (r) => !(r && typeof r === 'object' && 'error' in r)
    );
    const errors = results
      .filter((r): r is { error: string } => Boolean(r && typeof r === 'object' && 'error' in r))
      .map((r) =>
        'message' in r && r.message ? `${r.error}: ${r.message}` : r.error
      );

    // 4. Escritura masiva completada: invalida el caché del usuario.
    this.cache.invalidate(userId);

    return {
      created: createdTasks.length,
      tasks: createdTasks,
      errors: errors.length > 0 ? errors : undefined,
    };
  }

  // Actualiza un proyecto existente validando que el usuario tenga acceso.
  private async updateProject(
    userId: string,
    args: { projectId: string; name?: string; description?: string; status?: string }
  ) {
    // Validar acceso al proyecto
    const project = await obtenerProyectoPorId(args.projectId);
    if (!project) {
      return { error: 'not_found', message: 'Proyecto no encontrado' };
    }

    const userProjects = await this.cache.getProjects(userId);
    const hasAccess = userProjects.some((p) => p.id === args.projectId);
    if (!hasAccess) {
      return { error: 'access_denied', message: 'No tienes acceso a este proyecto' };
    }

    // Actualizar
    await actualizarProyecto(args.projectId, {
      name: args.name,
      description: args.description,
      status: args.status as 'active' | 'finished' | undefined,
    });

    // El nombre/estado del proyecto pudo cambiar: invalida el caché para que
    // la próxima list_projects y el chequeo de duplicados vean los datos nuevos.
    this.cache.invalidate(userId);

    // Retornar proyecto actualizado
    const updated = await obtenerProyectoPorId(args.projectId);
    if (!updated) {
      return {
        error: 'not_found',
        message: 'El proyecto se actualizó pero no se pudo recuperar su información',
      };
    }
    return {
      success: true,
      project: {
        id: updated.id,
        name: updated.name,
        description: updated.description,
        status: updated.status,
      },
      message: `Proyecto "${updated.name}" actualizado exitosamente`,
    };
  }

  // Actualiza una tarea existente validando acceso al proyecto que la contiene.
  private async updateTask(
    userId: string,
    args: {
      taskId: string;
      title?: string;
      description?: string;
      status?: string;
      assignedTo?: string;
      dueDate?: string;
    }
  ) {
    // Validar acceso al proyecto de la tarea
    const task = await obtenerTareaPorId(args.taskId);
    if (!task) {
      return { error: 'not_found', message: 'Tarea no encontrada' };
    }

    const userProjects = await this.cache.getProjects(userId);
    const hasAccess = userProjects.some((p) => p.id === task.project_id);
    if (!hasAccess) {
      return { error: 'access_denied', message: 'No tienes acceso a esta tarea' };
    }

    // Actualizar; el status puede venir como status_id numérico o texto
    const updates: { title?: string; description?: string; assigned_to?: string; due_date?: string; status_id?: number } = {
      title: args.title,
      description: args.description,
      assigned_to: args.assignedTo,
      due_date: args.dueDate,
    };
    if (args.status) {
      const statusId = parseInt(args.status, 10);
      if (!Number.isNaN(statusId)) {
        updates.status_id = statusId;
      }
    }

    const updated = await actualizarTarea(args.taskId, updates);

    if (!updated) {
      return {
        error: 'not_found',
        message: 'La tarea se actualizó pero no se pudo recuperar su información',
      };
    }

    // Resolver el nombre del usuario asignado (la query por ID no lo trae)
    let assignedToName: string | null = null;
    if (updated.assigned_to) {
      const assignee = await buscarUsuarioPorId(updated.assigned_to);
      assignedToName = assignee ? assignee.usuario : null;
    }

    return {
      success: true,
      task: {
        id: updated.id,
        title: updated.title,
        description: updated.description,
        status: updated.status_name,
        assigned_to: updated.assigned_to,
        assigned_to_name: assignedToName,
        due_date: updated.due_date,
      },
      message: `Tarea "${updated.title}" actualizada exitosamente`,
    };
  }

  // Agrega un miembro a un proyecto existente
  private async addProjectMember(
    userId: string,
    args: { projectId: string; userId: string }
  ) {
    const { projectId, userId: userToAddId } = args;

    // Validar que el proyecto exista
    const project = await obtenerProyectoPorId(projectId);
    if (!project) {
      return {
        error: 'not_found',
        message: 'Proyecto no encontrado',
      };
    }

    // Validar que el usuario autenticado tenga acceso al proyecto
    const userProjects = await this.cache.getProjects(userId);
    const hasAccess = userProjects.some((p) => p.id === projectId);
    if (!hasAccess) {
      return {
        error: 'access_denied',
        message: 'No tienes acceso a este proyecto',
      };
    }

    // Validar que el usuario a agregar exista
    const userToAdd = await buscarUsuarioPorId(userToAddId);
    if (!userToAdd) {
      return {
        error: 'user_not_found',
        message: `No se encontró el usuario con ID "${userToAddId}"`,
      };
    }

    // Obtener el rol "member"
    const memberRole = await buscarRolPorNombre('member');
    if (!memberRole) {
      throw new Error('Rol "member" no encontrado en la base de datos');
    }

    // Agregar el miembro
    try {
      await agregarMiembro(projectId, userToAddId, memberRole.id);
      // La lista de proyectos del usuario (con roles) cambió: invalida el caché.
      this.cache.invalidate(userId);
      // AC HU-04 (auditoría): el usuario AGREGADO ahora ve el proyecto en su
      // lista; invalida TAMBIÉN su caché para que su próxima list_projects
      // no sirva datos obsoletos desde el TTL.
      this.cache.invalidate(userToAddId);
      return {
        success: true,
        member: {
          id: userToAdd.id,
          name: userToAdd.usuario,
          email: userToAdd.email,
        },
        project: {
          id: project.id,
          name: project.name,
        },
        message: `Usuario "${userToAdd.usuario}" agregado exitosamente al proyecto "${project.name}"`,
      };
    } catch (error) {
      // Si el error es porque ya es miembro, devolver mensaje específico
      if (error instanceof Error && error.message.includes('duplicate key')) {
        return {
          error: 'already_member',
          message: `El usuario "${userToAdd.usuario}" ya es miembro del proyecto "${project.name}"`,
        };
      }
      throw error;
    }
  }
}
