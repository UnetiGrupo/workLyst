/** Contrato del servicio de tareas y adaptador axios. */
import { ZodError, z } from "zod";

import { api } from "#/lib/api";
import {
	mapBackendProjectDetail,
	mapBackendTask,
	STATUS_KEY_TO_LABEL,
} from "#/lib/tasks/mappers";
import {
	type BackendProjectDetail,
	BackendProjectDetailSchema,
	type BackendTask,
	BackendTaskSchema,
	type ProjectDetail,
	type Task,
	type TaskStatusKey,
	TasksError,
	type UpdateTaskInput,
} from "#/lib/tasks/types";

/** Operaciones de tareas que consumen la vista y el hook. */
export interface TasksService {
	getProjectDetail(projectId: string): Promise<ProjectDetail>;
	listTasks(projectId: string): Promise<Task[]>;
	createTask(
		projectId: string,
		title: string,
		description?: string,
		assignedTo?: string,
	): Promise<Task>;
	updateTask(taskId: string, values: UpdateTaskInput): Promise<Task>;
	updateTaskStatus(taskId: string, statusKey: TaskStatusKey): Promise<Task>;
}

/** Forma mínima de un AxiosError que nos interesa aquí. */
interface ErrorLike {
	isAxiosError?: boolean;
	response?: { status?: number; data?: { mensaje?: unknown } };
	request?: unknown;
}

const NETWORK_MESSAGE =
	"No pudimos conectar con el servidor. Revisa tu conexión e inténtalo de nuevo.";
const UNKNOWN_MESSAGE = "Algo salió mal. Inténtalo de nuevo más tarde.";
const NOT_FOUND_MESSAGE = "Proyecto no encontrado";
const FORBIDDEN_MESSAGE = "No tienes permiso para ver este proyecto";
const SESSION_MESSAGE = "Tu sesión no es válida. Inicia sesión de nuevo.";

function getBackendMessage(data: unknown): string | null {
	if (typeof data !== "object" || data === null) {
		return null;
	}
	const { mensaje } = data as { mensaje?: unknown };
	return typeof mensaje === "string" && mensaje.length > 0 ? mensaje : null;
}

/** Traduce cualquier error del cliente a `TasksError` normalizado. */
export function toTasksError(error: unknown): TasksError {
	// Si ya es un TasksError, se devuelve tal cual (idempotente).
	if (error instanceof TasksError) {
		return error;
	}

	// Errores de validación Zod: respuesta del servidor no cumple el schema.
	if (error instanceof ZodError) {
		return new TasksError("unknown", UNKNOWN_MESSAGE, 0);
	}

	const candidate = error as ErrorLike;

	// Error de red: petición sin respuesta del servidor (tiene `request`).
	if (
		candidate?.response === undefined &&
		(candidate.isAxiosError === true || candidate.request !== undefined)
	) {
		return new TasksError("network", NETWORK_MESSAGE, 0);
	}

	if (candidate?.response === undefined) {
		return new TasksError("unknown", UNKNOWN_MESSAGE, 0);
	}

	const status = candidate.response.status ?? 0;
	const backendMessage = getBackendMessage(candidate.response.data);

	if (status === 404) {
		return new TasksError(
			"not_found",
			backendMessage ?? NOT_FOUND_MESSAGE,
			404,
		);
	}

	if (status === 403) {
		return new TasksError(
			"forbidden",
			backendMessage ?? FORBIDDEN_MESSAGE,
			403,
		);
	}

	if (status === 401) {
		return new TasksError("session", backendMessage ?? SESSION_MESSAGE, 401);
	}

	return new TasksError("unknown", backendMessage ?? UNKNOWN_MESSAGE, status);
}

/** Adaptador axios contra el contrato REST de tareas. */
export const tasksService: TasksService = {
	async getProjectDetail(projectId: string): Promise<ProjectDetail> {
		try {
			const response = await api.get<BackendProjectDetail>(
				`/api/projects/${projectId}`,
			);
			const parsed = BackendProjectDetailSchema.parse(response.data);
			return mapBackendProjectDetail(parsed);
		} catch (error) {
			throw toTasksError(error);
		}
	},

	async listTasks(projectId: string): Promise<Task[]> {
		try {
			// El backend devuelve el array directo, sin envoltura.
			const response = await api.get<BackendTask[]>(
				`/api/projects/${projectId}/tasks`,
			);
			const parsed = z.array(BackendTaskSchema).parse(response.data);
			return parsed.map(mapBackendTask);
		} catch (error) {
			throw toTasksError(error);
		}
	},

	async createTask(
		projectId: string,
		title: string,
		description?: string,
		assignedTo?: string,
	): Promise<Task> {
		try {
			const response = await api.post<{
				mensaje: string;
				tarea: BackendTask;
			}>(`/api/projects/${projectId}/tasks`, {
				titulo: title,
				descripcion: description,
				asignado_a: assignedTo,
			});
			const tarea = BackendTaskSchema.parse(response.data.tarea);
			return mapBackendTask(tarea);
		} catch (error) {
			throw toTasksError(error);
		}
	},

	async updateTaskStatus(
		taskId: string,
		statusKey: TaskStatusKey,
	): Promise<Task> {
		try {
			const statusLabel = STATUS_KEY_TO_LABEL[statusKey];
			if (!statusLabel) {
				throw new Error(`Unknown status key: ${statusKey}`);
			}

			const response = await api.put<{
				mensaje: string;
				tarea: BackendTask;
			}>(`/api/tasks/${taskId}`, { estado: statusLabel });
			const tarea = BackendTaskSchema.parse(response.data.tarea);
			return mapBackendTask(tarea);
		} catch (error) {
			throw toTasksError(error);
		}
	},

	async updateTask(taskId: string, values: UpdateTaskInput): Promise<Task> {
		try {
			const response = await api.put<{
				mensaje: string;
				tarea: BackendTask;
			}>(`/api/tasks/${taskId}`, {
				titulo: values.title,
				descripcion: values.description,
				estado: STATUS_KEY_TO_LABEL[values.statusKey],
				asignado_a: values.assignedTo,
				fecha_limite: values.dueDate,
			});
			const tarea = BackendTaskSchema.parse(response.data.tarea);
			return mapBackendTask(tarea);
		} catch (error) {
			throw toTasksError(error);
		}
	},
};
