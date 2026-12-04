/** Tipo compartido del módulo de proyectos (contrato real del backend). */

/** Estado del proyecto tal como viaja en el contrato: ya sin traducción. */
export type ProjectStatus = "active" | "finished";

/** Miembro simplificado para la UI. */
export interface ProjectMember {
	id: string;
	nombre: string;
	email?: string;
}

/** Proyecto en formato del contrato REST (el listado añade `rol`). */
export interface BackendProject {
	id: string;
	nombre: string;
	descripcion: string | null;
	creadorId: string;
	estado: ProjectStatus;
	creadoEn: string;
	actualizadoEn: string;
	/** Rol del usuario en el proyecto; solo presente en listados. */
	rol?: string;
	/** Total de tareas del proyecto. */
	totalTareas?: number;
	/** Total de tareas completadas. */
	tareasCompletadas?: number;
	/** Miembros del proyecto (opcional en listados). */
	miembros?: Array<{ id: string; nombre: string; email?: string; rol?: string; fechaUnion?: string }>;
}

/** Miembro del detalle del proyecto (`GET /api/projects/:id`). */
export interface BackendMember {
	id: string;
	nombre: string;
	email: string;
	rol: string;
	fechaUnion: string;
}

/** Proyecto en su modelo de UI: solo campos reales, sin ficticios. */
export interface Project {
	id: string;
	nombre: string;
	descripcion: string | null;
	estado: ProjectStatus;
	creadorId: string;
	creadorNombre: string;
	creadoEn: string;
	actualizadoEn: string;
	miembros?: ProjectMember[];
	progreso?: {
		completadas: number;
		total: number;
	};
}

/** Estado completo de los filtros de la vista: búsqueda y estado. */
export interface ProjectFilters {
	search: string;
	status: "todos" | ProjectStatus;
}

/** Valores del formulario del modal de crear/editar. */
export interface ProjectFormValues {
	nombre: string;
	descripcion: string;
	memberIds?: string[];
}

/** Entrada del servicio para crear un proyecto. */
export interface CreateProjectInput {
	nombre: string;
	descripcion: string;
	memberIds?: string[];
}

/** Entrada del servicio para editar un proyecto. */
export interface EditProjectInput {
	nombre: string;
	descripcion: string;
}

/** Códigos de error normalizados del módulo de proyectos. */
export type ProjectsErrorCode =
	| "missing_name"
	| "not_found"
	| "session"
	| "api_key"
	| "network"
	| "unknown";

/**
 * Error normalizado del módulo. `status` es el código HTTP o 0 cuando no hubo
 * respuesta (error de red).
 */
export class ProjectsError extends Error {
	readonly code: ProjectsErrorCode;
	readonly status: number;

	constructor(code: ProjectsErrorCode, message: string, status: number) {
		super(message);
		this.name = "ProjectsError";
		this.code = code;
		this.status = status;
	}
}
