/** Constantes y helpers compartidos del drag & drop nativo del tablero. */
import type { TaskStatusKey } from "#/lib/tasks/types";

/** Tipo MIME con el id de la tarea arrastrada. */
export const DRAG_TASK_ID_TYPE = "text/plain";

/** Tipo MIME con el estado de origen de la tarea arrastrada. */
export const DRAG_TASK_STATUS_TYPE = "application/x-worklyst-task-status";

const STATUS_KEYS: TaskStatusKey[] = [
	"pending",
	"in_progress",
	"completed",
	"overdue",
];

/** Type guard de `TaskStatusKey` para leer el dataTransfer sin castings. */
export function isTaskStatusKey(value: unknown): value is TaskStatusKey {
	return typeof value === "string" && (STATUS_KEYS as string[]).includes(value);
}
