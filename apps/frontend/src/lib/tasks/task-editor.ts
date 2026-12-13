/** Validación y normalización de los campos editables de una tarea. */
import { z } from "zod";

import type { Task, UpdateTaskInput } from "#/lib/tasks/types";

export const TaskEditorDraftSchema = z.object({
	title: z.string().trim().min(1, "El título es obligatorio."),
	description: z.string(),
	statusKey: z.enum(["pending", "in_progress", "completed", "overdue"]),
	assignedTo: z.string(),
	dueDate: z.string(),
});

export type TaskEditorDraft = z.input<typeof TaskEditorDraftSchema>;

export class TaskEditorValidationError extends Error {
	constructor(message: string) {
		super(message);
		this.name = "TaskEditorValidationError";
	}
}

/** Adapta el modelo de tarea a los valores editables del formulario. */
export function createTaskEditorDraft(task: Task): TaskEditorDraft {
	return {
		title: task.title,
		description: task.description ?? "",
		statusKey: task.statusKey,
		assignedTo: task.assignedTo ?? "",
		dueDate: task.dueDate?.slice(0, 10) ?? "",
	};
}

/** Valida el borrador y lo normaliza al contrato de actualización del servicio. */
export function toUpdateTaskInput(draft: TaskEditorDraft): UpdateTaskInput {
	const result = TaskEditorDraftSchema.safeParse(draft);
	if (!result.success) {
		throw new TaskEditorValidationError(
			result.error.issues[0]?.message ?? "Revisa los datos de la tarea.",
		);
	}

	return {
		title: result.data.title,
		description: result.data.description.trim() || null,
		statusKey: result.data.statusKey,
		assignedTo: result.data.assignedTo || null,
		dueDate: result.data.dueDate || null,
	};
}
