/** Tipo compartido del módulo de proyectos (contrato real del backend). */
import { z } from "zod";

/** Estado del proyecto tal como viaja en el contrato: ya sin traducción. */
export type ProjectStatus = "active" | "finished";

/** Miembro simplificado para la UI. */
export interface ProjectMember {
	id: string;
	nombre: string;
	email?: string;
}

/** Proyecto tal como llega del contrato REST (el listado añade `rol` y `progreso`). */
export const BackendProjectSchema = z.object({
	id: z.string(),
	nombre: z.string(),
	descripcion: z.string().nullable(),
	creadorId: z.string(),
	/** Nombre del creador cuando el listado lo trae (`owner_name`). */
	creadorNombre: z.string().optional(),
	estado: z.enum(["active", "finished"]),
	creadoEn: z.string(),
	actualizadoEn: z.string(),
	/** Rol del usuario en el proyecto; solo presente en listados. */
	rol: z.string().optional(),
	/** Total de tareas (forma plana del detalle); los listados usan `progreso`. */
	totalTareas: z.number().optional(),
	/** Tareas completadas (forma plana del detalle); los listados usan `progreso`. */
	tareasCompletadas: z.number().optional(),
	/** Progreso en vivo del listado (`GET /api/projects`). */
	progreso: z
		.object({
			completadas: z.number(),
			total: z.number(),
		})
		.optional(),
	/** Miembros del proyecto (opcional según el endpoint). */
	miembros: z
		.array(
			z.object({
				id: z.string(),
				nombre: z.string(),
				email: z.string().optional(),
				rol: z.string().optional(),
				fechaUnion: z.string().optional(),
			}),
		)
		.optional(),
});

export type BackendProject = z.infer<typeof BackendProjectSchema>;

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
	/** Grupo al que vincular el proyecto (solo en creación). */
	grupoId?: string | null;
}

/** Entrada del servicio para crear un proyecto. */
export interface CreateProjectInput {
	nombre: string;
	descripcion: string;
	memberIds?: string[];
	/** Grupo al que vincular el proyecto (solo en creación). */
	grupoId?: string;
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
