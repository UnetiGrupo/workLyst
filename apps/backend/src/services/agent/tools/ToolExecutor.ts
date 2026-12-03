import { crearProyecto, obtenerProyectosUsuario } from '../../models/projectModel';
import { buscarRolPorNombre } from '../../models/roleModel';

// Argumentos de la tool create_project
interface CreateProjectArgs {
  name: string;
  description?: string;
}

// Switch que mapea el nombre de la tool a la llamada al modelo correspondiente.
// Todas las tools operan exclusivamente sobre el userId autenticado.
export class ToolExecutor {
  async execute(toolName: string, args: Record<string, any>, userId: string): Promise<unknown> {
    switch (toolName) {
      case 'create_project':
        return await this.createProject(userId, args as CreateProjectArgs);
      default:
        throw new Error(`Tool desconocida: ${toolName}`);
    }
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

    // Verificar si ya existe un proyecto con ese nombre (comparación sin mayúsculas/minúsculas)
    const existingProjects = await obtenerProyectosUsuario(userId);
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

    return {
      success: true,
      project: {
        id: project.id,
        name: project.name,
        description: project.description,
        status: project.status,
      },
      message: `Proyecto "${project.name}" creado exitosamente`,
    };
  }
}
