/** Tipos compartidos del módulo de grupos (contrato real del backend). */
import { z } from "zod";

/** Esquema de un grupo tal como llega de `GET /api/groups`. */
export const BackendGroupSchema = z.object({
	id: z.string(),
	nombre: z.string(),
	descripcion: z.string().nullable(),
	/** Nombre del creador; puede faltar si la cuenta fue borrada. */
	creador: z.string().nullable(),
	/** Nombre legible del estado ("activo", etc.). */
	estado: z.string(),
	creado_en: z.string(),
	/** Contadores añadidos por el backend en paralelo; siempre presentes. */
	total_miembros: z.number(),
	total_proyectos: z.number(),
});

export type BackendGroup = z.infer<typeof BackendGroupSchema>;

/** Esquema de la respuesta de creación: el backend aún no conoce los contadores. */
export const BackendCreatedGroupSchema = BackendGroupSchema.omit({
	total_miembros: true,
	total_proyectos: true,
});

/** Grupo en su modelo de UI: campos normalizados en inglés. */
export interface Group {
	id: string;
	nombre: string;
	descripcion: string | null;
	creador: string | null;
	creadoEn: string;
	totalMiembros: number;
	totalProyectos: number;
}

/** Valores del formulario de crear grupo. */
export interface GroupFormValues {
	nombre: string;
	descripcion: string;
}

/** Códigos de error normalizados del módulo de grupos. */
export type GroupsErrorCode =
	| "missing_name"
	| "not_found"
	| "forbidden"
	| "session"
	| "network"
	| "unknown";

/**
 * Error normalizado del módulo. `status` es el código HTTP o 0 cuando no hubo
 * respuesta (error de red).
 */
export class GroupsError extends Error {
	readonly code: GroupsErrorCode;
	readonly status: number;

	constructor(code: GroupsErrorCode, message: string, status: number) {
		super(message);
		this.name = "GroupsError";
		this.code = code;
		this.status = status;
	}
}

/** Traduce el contrato del backend al modelo de UI (pura, sin efectos). */
export function mapBackendGroup(raw: BackendGroup): Group {
	return {
		id: raw.id,
		nombre: raw.nombre,
		descripcion: raw.descripcion,
		creador: raw.creador,
		creadoEn: raw.creado_en,
		totalMiembros: raw.total_miembros,
		totalProyectos: raw.total_proyectos,
	};
}
