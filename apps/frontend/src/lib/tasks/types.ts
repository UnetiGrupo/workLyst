/** Tipos compartidos del módulo de tareas (contrato real del backend). */
import { z } from "zod";

/** Esquema de una tarea tal como llega de `GET /api/projects/:projectId/tasks`. */
export const BackendTaskSchema = z.object({
	id: z.string(),
	proyecto_id: z.string(),
	titulo: z.string(),
	descripcion: z.string().nullable(),
	/** Nombre legible del estado: "Pendiente", "En Progreso", "Completada", "Vencida". */
	estado: z.string(),
	id_estado: z.number(),
	color_estado: z.string().nullable().optional(),
	asignado_a: z.string().nullable(),
	asignado_a_nombre: z.string().nullable().optional(),
	fecha_limite: z.string().nullable(),
	creado_en: z.string(),
});

export type BackendTask = z.infer<typeof BackendTaskSchema>;

/** Keys de estado para agrupar las tareas en columnas del tablero. */
export type TaskStatusKey = "pending" | "in_progress" | "completed" | "overdue";

/** Campos editables por el endpoint existente de actualización de tareas. */
export interface UpdateTaskInput {
	title: string;
	description: string | null;
	statusKey: TaskStatusKey;
	assignedTo: string | null;
	dueDate: string | null;
}

/** Estado de guardado para el inspector de tareas. */
export interface TaskUpdateFeedback {
	taskId: string;
	status: "pending" | "success" | "error";
	message: string | null;
}

/** Tarea en su modelo de UI: campos normalizados en inglés. */
export interface Task {
	id: string;
	projectId: string;
	title: string;
	description: string | null;
	/** Label del estado tal como llega del backend ("Pendiente", etc.). */
	statusLabel: string;
	/** Key derivada de `statusLabel` para agrupar en columnas. */
	statusKey: TaskStatusKey;
	/** Color hex del estado; puede faltar en el contrato. */
	statusColor: string | null;
	assignedTo: string | null;
	assignedToName: string | null;
	dueDate: string | null;
	createdAt: string;
	/** true mientras la tarjeta es un placeholder optimista sin confirmar. */
	isOptimistic?: boolean;
	/** true si la tarea está vencida (mapeada desde estado "Vencida" del backend). */
	isOverdue?: boolean;
	/** Estado especial del agente (ej: "Agente trabajando", "Listo para revisar"). */
	agentStatus?: string | null;
}

/** Columna del tablero Kanban: un estado con sus tareas agrupadas. */
export interface KanbanColumn {
	key: TaskStatusKey;
	label: string;
	/** Color de referencia del estado cuando la tarea no trae el suyo. */
	color: string;
	tasks: Task[];
}

/** Esquema del detalle del proyecto (`GET /api/projects/:id`). */
export const BackendProjectDetailSchema = z.object({
	id: z.string(),
	nombre: z.string(),
	descripcion: z.string().nullable(),
	creadorId: z.string(),
	estado: z.enum(["active", "finished"]),
	creadoEn: z.string(),
	actualizadoEn: z.string(),
	miembros: z.array(
		z.object({
			id: z.string(),
			nombre: z.string(),
			email: z.string(),
			rol: z.string(),
			fechaUnion: z.string(),
		}),
	),
	totalTareas: z.number(),
	tareasCompletadas: z.number(),
});

export type BackendProjectDetail = z.infer<typeof BackendProjectDetailSchema>;

/** Miembro del detalle del proyecto en su modelo de UI. */
export interface Member {
	id: string;
	nombre: string;
	email: string;
	rol: string;
	fechaUnion: string;
}

/** Detalle del proyecto en su modelo de UI (para la vista del tablero). */
export interface ProjectDetail {
	id: string;
	nombre: string;
	descripcion: string | null;
	estado: "active" | "finished";
	creadorId: string;
	creadoEn: string;
	actualizadoEn: string;
	miembros: Member[];
	totalTareas: number;
	tareasCompletadas: number;
}

/** Códigos de error normalizados del módulo de tareas. */
export type TasksErrorCode =
	| "not_found"
	| "forbidden"
	| "session"
	| "network"
	| "unknown";

/**
 * Error normalizado del módulo. `status` es el código HTTP o 0 cuando no hubo
 * respuesta (error de red).
 */
export class TasksError extends Error {
	readonly code: TasksErrorCode;
	readonly status: number;

	constructor(code: TasksErrorCode, message: string, status: number) {
		super(message);
		this.name = "TasksError";
		this.code = code;
		this.status = status;
	}
}
