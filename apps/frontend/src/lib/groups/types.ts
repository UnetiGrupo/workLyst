/** Tipos compartidos del módulo de grupos (contrato real del backend). */
import { z } from "zod";

import type { User } from "#/lib/user-api";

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

/** Miembro del detalle tal como llega de `GET /api/groups/:id`. */
export const BackendGroupMemberSchema = z.object({
	id: z.string(),
	nombre: z.string(),
	email: z.string(),
	fecha_union: z.string(),
});

export type BackendGroupMember = z.infer<typeof BackendGroupMemberSchema>;

/** Detalle del backend: el grupo con sus miembros. */
export const BackendGroupDetailSchema = BackendGroupSchema.extend({
	miembros: z.array(BackendGroupMemberSchema),
});

export type BackendGroupDetail = z.infer<typeof BackendGroupDetailSchema>;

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

/** Detalle de un grupo con sus miembros (`GET /api/groups/:id`). */
export interface GroupDetail extends Group {
	/** Miembros del grupo en el modelo de usuario de la UI. */
	miembros: User[];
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

/** Traduce el detalle del backend al modelo de UI (pura, sin efectos). */
export function mapBackendGroupDetail(raw: BackendGroupDetail): GroupDetail {
	return {
		...mapBackendGroup(raw),
		miembros: raw.miembros.map((member) => ({
			id: member.id,
			nombre: member.nombre,
			email: member.email,
		})),
	};
}
