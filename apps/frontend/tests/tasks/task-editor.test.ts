import { describe, expect, it } from "vitest";

import {
	createTaskEditorDraft,
	TaskEditorValidationError,
	toUpdateTaskInput,
} from "#/lib/tasks/task-editor";
import type { Task } from "#/lib/tasks/types";

const task: Task = {
	id: "t1",
	projectId: "p1",
	title: " Preparar entrega ",
	description: null,
	statusLabel: "Pendiente",
	statusKey: "pending",
	statusColor: null,
	assignedTo: null,
	assignedToName: null,
	dueDate: "2026-07-01T00:00:00.000Z",
	createdAt: "2026-06-01",
};

describe("task editor helpers", () => {
	it("creates an editor draft from a task", () => {
		expect(createTaskEditorDraft(task)).toEqual({
			title: " Preparar entrega ",
			description: "",
			statusKey: "pending",
			assignedTo: "",
			dueDate: "2026-07-01",
		});
	});

	it("validates and normalizes editable values for the API", () => {
		expect(
			toUpdateTaskInput({
				title: "  Preparar entrega  ",
				description: "  Contexto  ",
				statusKey: "completed",
				assignedTo: "u1",
				dueDate: "2026-07-01",
			}),
		).toEqual({
			title: "Preparar entrega",
			description: "Contexto",
			statusKey: "completed",
			assignedTo: "u1",
			dueDate: "2026-07-01",
		});
	});

	it("converts blank optional values to null", () => {
		expect(
			toUpdateTaskInput({
				title: "Revisar",
				description: "",
				statusKey: "pending",
				assignedTo: "",
				dueDate: "",
			}),
		).toMatchObject({
			description: null,
			assignedTo: null,
			dueDate: null,
		});
	});

	it("rejects a blank title with a user-facing validation error", () => {
		expect(() =>
			toUpdateTaskInput({
				title: "  ",
				description: "",
				statusKey: "pending",
				assignedTo: "",
				dueDate: "",
			}),
		).toThrowError(new TaskEditorValidationError("El título es obligatorio."));
	});
});
