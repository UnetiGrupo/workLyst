import { act, renderHook, waitFor } from "@testing-library/react";
import { StrictMode } from "react";
import { afterEach, describe, expect, it, type Mock, vi } from "vitest";

import { useProjectBoard } from "#/hooks/use-project-board";
import type { TasksService } from "#/lib/tasks/api";
import { TasksError, type ProjectDetail, type Task } from "#/lib/tasks/types";

// Doble del servicio inyectado en el hook: ninguna llamada toca el mock real.

type ServiceDouble = TasksService & {
	getProjectDetail: Mock;
	listTasks: Mock;
	createTask: Mock;
	updateTask: Mock;
	updateTaskStatus: Mock;
};

function makeProjectDetail(
	overrides: Partial<ProjectDetail> = {},
): ProjectDetail {
	return {
		id: "p1",
		nombre: "Proyecto base",
		descripcion: "Descripción",
		estado: "active",
		creadorId: "Ada Lovelace",
		creadoEn: "2026-06-01",
		actualizadoEn: "2026-06-02",
		miembros: [],
		totalTareas: 3,
		tareasCompletadas: 1,
		...overrides,
	};
}

function makeTask(overrides: Partial<Task> = {}): Task {
	return {
		id: "t1",
		projectId: "p1",
		title: "Tarea base",
		description: null,
		statusLabel: "Pendiente",
		statusKey: "pending",
		statusColor: null,
		assignedTo: null,
		assignedToName: null,
		dueDate: null,
		createdAt: "2026-06-01",
		...overrides,
	};
}

function makeService(): ServiceDouble {
	return {
		getProjectDetail: vi.fn().mockResolvedValue(makeProjectDetail()),
		listTasks: vi.fn().mockResolvedValue([]),
		createTask: vi.fn().mockResolvedValue(makeTask()),
		updateTask: vi.fn().mockResolvedValue(makeTask()),
		updateTaskStatus: vi.fn().mockResolvedValue(makeTask()),
	};
}

function deferred<T>() {
	let resolve!: (value: T) => void;
	let reject!: (reason?: unknown) => void;
	const promise = new Promise<T>((res, rej) => {
		resolve = res;
		reject = rej;
	});
	return { promise, resolve, reject };
}

afterEach(() => {
	vi.restoreAllMocks();
});

describe("useProjectBoard load", () => {
	it("requests the detail and the tasks in parallel with the project id", async () => {
		const detail = deferred<ProjectDetail>();
		const tasks = deferred<Task[]>();
		const service = makeService();
		service.getProjectDetail.mockReturnValue(detail.promise);
		service.listTasks.mockReturnValue(tasks.promise);

		const { result } = renderHook(() => useProjectBoard("p1", service));
		expect(result.current.boardStatus).toBe("loading");

		// Ninguna respuesta ha llegado: ambas peticiones ya están en vuelo.
		expect(service.getProjectDetail).toHaveBeenCalledWith("p1");
		expect(service.listTasks).toHaveBeenCalledWith("p1");

		await act(async () => {
			detail.resolve(makeProjectDetail());
			tasks.resolve([makeTask()]);
		});
		await waitFor(() => expect(result.current.boardStatus).toBe("ready"));
	});

	it("reaches ready with the project, the tasks and the grouped columns", async () => {
		const service = makeService();
		service.listTasks.mockResolvedValue([
			makeTask({ id: "a", statusKey: "pending" }),
			makeTask({ id: "b", statusKey: "in_progress" }),
			makeTask({ id: "c", statusKey: "completed" }),
		]);

		const { result } = renderHook(() => useProjectBoard("p1", service));
		await waitFor(() => expect(result.current.boardStatus).toBe("ready"));

		expect(result.current.project).toEqual(makeProjectDetail());
		expect(result.current.tasks).toHaveLength(3);

		const [pending, inProgress, completed, overdue] = result.current.columns;
		expect(pending.tasks.map((task) => task.id)).toEqual(["a"]);
		expect(inProgress.tasks.map((task) => task.id)).toEqual(["b"]);
		expect(completed.tasks.map((task) => task.id)).toEqual(["c"]);
		expect(overdue.tasks).toEqual([]);
	});

	it("updates task details and resolves the assigned member name", async () => {
		const service = makeService();
		service.listTasks.mockResolvedValue([makeTask()]);
		service.getProjectDetail.mockResolvedValue(
			makeProjectDetail({
				miembros: [
					{
						id: "u1",
						nombre: "Ada Lovelace",
						email: "ada@example.com",
						rol: "member",
						fechaUnion: "2026-06-01",
					},
				],
			}),
		);
		service.updateTask.mockResolvedValue(
			makeTask({
				title: "Tarea editada",
				statusKey: "completed",
				statusLabel: "Completada",
				assignedTo: "u1",
				assignedToName: null,
			}),
		);
		const { result } = renderHook(() => useProjectBoard("p1", service));
		await waitFor(() => expect(result.current.boardStatus).toBe("ready"));

		const values = {
			title: "Tarea editada",
			description: "Descripción actualizada",
			statusKey: "completed" as const,
			assignedTo: "u1",
			dueDate: "2026-07-01",
		};
		await act(async () => {
			await result.current.updateTask("t1", values);
		});

		expect(service.updateTask).toHaveBeenCalledWith("t1", values);
		expect(result.current.tasks[0]).toMatchObject({
			title: "Tarea editada",
			statusKey: "completed",
			assignedToName: "Ada Lovelace",
		});
		expect(result.current.taskUpdateFeedback).toEqual({
			taskId: "t1",
			status: "success",
			message: "Cambios guardados.",
		});

		act(() => {
			result.current.clearTaskUpdateFeedback();
		});
		expect(result.current.taskUpdateFeedback).toBeNull();
	});

	it("requests the board once under StrictMode", async () => {
		const service = makeService();
		renderHook(() => useProjectBoard("p1", service), { wrapper: StrictMode });

		await waitFor(() => expect(service.listTasks).toHaveBeenCalled());
		expect(service.getProjectDetail).toHaveBeenCalledTimes(1);
		expect(service.listTasks).toHaveBeenCalledTimes(1);
	});

	it("exposes a reload that fetches the board again", async () => {
		const service = makeService();
		const { result } = renderHook(() => useProjectBoard("p1", service));
		await waitFor(() => expect(result.current.boardStatus).toBe("ready"));

		await act(async () => {
			await result.current.reload();
		});

		expect(service.getProjectDetail).toHaveBeenCalledTimes(2);
		expect(service.listTasks).toHaveBeenCalledTimes(2);
	});

	it("surfaces a friendly message when the load fails", async () => {
		const service = makeService();
		service.getProjectDetail.mockRejectedValue(
			new TasksError("not_found", "Proyecto no encontrado", 404),
		);

		const { result } = renderHook(() => useProjectBoard("p1", service));
		await waitFor(() => expect(result.current.boardStatus).toBe("error"));

		expect(result.current.boardError).toBe("Proyecto no encontrado");
		expect(result.current.project).toBeNull();
	});
});

describe("useProjectBoard inline create form", () => {
	it("opens and closes the create form for a column", async () => {
		const service = makeService();
		const { result } = renderHook(() => useProjectBoard("p1", service));
		await waitFor(() => expect(result.current.boardStatus).toBe("ready"));

		expect(result.current.activeFormColumn).toBeNull();

		await act(async () => {
			result.current.openCreateForm("in_progress");
		});
		expect(result.current.activeFormColumn).toBe("in_progress");

		await act(async () => {
			result.current.closeCreateForm();
		});
		expect(result.current.activeFormColumn).toBeNull();
	});

	it("ignores the create form on the overdue column", async () => {
		const service = makeService();
		const { result } = renderHook(() => useProjectBoard("p1", service));
		await waitFor(() => expect(result.current.boardStatus).toBe("ready"));

		await act(async () => {
			result.current.openCreateForm("overdue");
		});
		expect(result.current.activeFormColumn).toBeNull();
	});
});

describe("useProjectBoard createTask", () => {
	it("shows an optimistic pending card and replaces it once confirmed", async () => {
		const service = makeService();
		const created = deferred<Task>();
		service.createTask.mockReturnValue(created.promise);

		const { result } = renderHook(() => useProjectBoard("p1", service));
		await waitFor(() => expect(result.current.boardStatus).toBe("ready"));

		let creation: Promise<void> | undefined;
		await act(async () => {
			creation = result.current.createTask("pending", "Nueva tarea");
		});

		// La tarjeta optimista ya está en Pendiente antes de la respuesta.
		expect(service.createTask).toHaveBeenCalledWith("p1", "Nueva tarea", undefined, undefined);
		const optimistic = result.current.tasks[0];
		expect(optimistic.title).toBe("Nueva tarea");
		expect(optimistic.statusKey).toBe("pending");
		expect(optimistic.isOptimistic).toBe(true);
		expect(result.current.columns[0].tasks.map((task) => task.id)).toContain(
			optimistic.id,
		);

		await act(async () => {
			created.resolve(makeTask({ id: "real", title: "Nueva tarea" }));
			await creation;
		});

		// Confirmación: la temporal se sustituye por la tarea real.
		expect(service.updateTaskStatus).not.toHaveBeenCalled();
		expect(result.current.tasks.map((task) => task.id)).toEqual(["real"]);
		expect(result.current.tasks[0].isOptimistic).toBeUndefined();
	});

	it("moves the task to the chosen column when it is not pending", async () => {
		const service = makeService();
		service.createTask.mockResolvedValue(
			makeTask({ id: "real", title: "Rápida" }),
		);
		service.updateTaskStatus.mockResolvedValue(
			makeTask({
				id: "real",
				title: "Rápida",
				statusLabel: "En Progreso",
				statusKey: "in_progress",
			}),
		);

		const { result } = renderHook(() => useProjectBoard("p1", service));
		await waitFor(() => expect(result.current.boardStatus).toBe("ready"));

		await act(async () => {
			await result.current.createTask("in_progress", "Rápida");
		});

		expect(service.updateTaskStatus).toHaveBeenCalledWith("real", "in_progress");
		expect(result.current.columns[1].tasks.map((task) => task.id)).toEqual([
			"real",
		]);
		expect(result.current.columns[0].tasks).toEqual([]);
	});

	it("is a no-op on the overdue column", async () => {
		const service = makeService();
		const { result } = renderHook(() => useProjectBoard("p1", service));
		await waitFor(() => expect(result.current.boardStatus).toBe("ready"));

		await act(async () => {
			await result.current.createTask("overdue", "Imposible");
		});

		expect(service.createTask).not.toHaveBeenCalled();
		expect(service.updateTaskStatus).not.toHaveBeenCalled();
		expect(result.current.tasks).toEqual([]);
	});

	it("rolls back the optimistic card and raises an error toast on failure", async () => {
		const service = makeService();
		service.createTask.mockRejectedValue(
			new TasksError("network", "Sin conexión", 0),
		);

		const { result } = renderHook(() => useProjectBoard("p1", service));
		await waitFor(() => expect(result.current.boardStatus).toBe("ready"));

		await act(async () => {
			await expect(
				result.current.createTask("pending", "Fallida"),
			).rejects.toThrow();
		});

		// Rollback: no queda ninguna tarjeta ni optimista ni real.
		expect(result.current.tasks).toEqual([]);
		expect(result.current.toast).toEqual({
			message: "No se pudo crear la tarea",
			type: "error",
		});
	});

	it("rolls back too when the move after the creation fails", async () => {
		const service = makeService();
		service.createTask.mockResolvedValue(
			makeTask({ id: "real", title: "Rápida" }),
		);
		service.updateTaskStatus.mockRejectedValue(
			new TasksError("unknown", "Algo salió mal", 500),
		);

		const { result } = renderHook(() => useProjectBoard("p1", service));
		await waitFor(() => expect(result.current.boardStatus).toBe("ready"));

		await act(async () => {
			await expect(
				result.current.createTask("completed", "Rápida"),
			).rejects.toThrow();
		});

		expect(result.current.tasks).toEqual([]);
		expect(result.current.toast?.message).toBe("No se pudo crear la tarea");
	});

	it("resolves assignedToName from project members when creating an assigned task", async () => {
		const service = makeService();
		service.getProjectDetail.mockResolvedValue(
			makeProjectDetail({
				miembros: [
					{
						id: "u1",
						nombre: "Ada Lovelace",
						email: "ada@example.com",
						rol: "admin",
						fechaUnion: "2026-06-01",
					},
				],
			}),
		);
		const created = deferred<Task>();
		service.createTask.mockReturnValue(created.promise);

		const { result } = renderHook(() => useProjectBoard("p1", service));
		await waitFor(() => expect(result.current.boardStatus).toBe("ready"));

		let creation: Promise<void> | undefined;
		await act(async () => {
			creation = result.current.createTask("pending", "Con asignado", undefined, "u1");
		});

		expect(result.current.tasks[0].assignedToName).toBe("Ada Lovelace");

		await act(async () => {
			created.resolve(
				makeTask({
					id: "real",
					title: "Con asignado",
					assignedTo: "u1",
					assignedToName: null,
				}),
			);
			await creation;
		});

		expect(result.current.tasks[0].assignedToName).toBe("Ada Lovelace");
	});

	it("dismisses the toast manually", async () => {
		const service = makeService();
		service.createTask.mockRejectedValue(
			new TasksError("network", "Sin conexión", 0),
		);

		const { result } = renderHook(() => useProjectBoard("p1", service));
		await waitFor(() => expect(result.current.boardStatus).toBe("ready"));

		await act(async () => {
			await expect(result.current.createTask("pending", "Fallida")).rejects.toThrow();
		});
		expect(result.current.toast).not.toBeNull();

		await act(async () => {
			result.current.dismissToast();
		});
		expect(result.current.toast).toBeNull();
	});

	it("auto-dismisses the toast after 3 seconds", async () => {
		const service = makeService();
		service.createTask.mockRejectedValue(
			new TasksError("network", "Sin conexión", 0),
		);

		const { result } = renderHook(() => useProjectBoard("p1", service));
		await waitFor(() => expect(result.current.boardStatus).toBe("ready"));

		// Fake timers solo para el temporizador del toast.
		vi.useFakeTimers();
		try {
			await act(async () => {
				await expect(
					result.current.createTask("pending", "Fallida"),
				).rejects.toThrow();
			});
			expect(result.current.toast).not.toBeNull();

			await act(async () => {
				await vi.advanceTimersByTimeAsync(3000);
			});
			expect(result.current.toast).toBeNull();
		} finally {
			vi.useRealTimers();
		}
	});
});

describe("useProjectBoard moveTask", () => {
	it("moves the card optimistically before the backend confirms", async () => {
		const service = makeService();
		const update = deferred<Task>();
		service.updateTaskStatus.mockReturnValue(update.promise);
		service.listTasks.mockResolvedValue([makeTask({ id: "t1" })]);

		const { result } = renderHook(() => useProjectBoard("p1", service));
		await waitFor(() => expect(result.current.boardStatus).toBe("ready"));

		let move: Promise<void> | undefined;
		await act(async () => {
			move = result.current.moveTask("t1", "pending", "in_progress");
		});

		// La tarjeta ya está en En Progreso antes de la respuesta del backend.
		expect(service.updateTaskStatus).toHaveBeenCalledWith(
			"t1",
			"in_progress",
		);
		expect(result.current.columns[0].tasks.map((task) => task.id)).toEqual(
			[],
		);
		expect(result.current.columns[1].tasks.map((task) => task.id)).toEqual([
			"t1",
		]);
		expect(result.current.tasks[0].statusKey).toBe("in_progress");
		expect(result.current.tasks[0].statusLabel).toBe("En Progreso");

		await act(async () => {
			update.resolve(
				makeTask({
					id: "t1",
					statusLabel: "En Progreso",
					statusKey: "in_progress",
					statusColor: "#3B82F6",
				}),
			);
			await move;
		});

		// Confirmación: la tarea queda con los datos del backend.
		expect(result.current.tasks[0].statusColor).toBe("#3B82F6");
		expect(result.current.toast).toBeNull();
	});

	it("is a no-op when dropping on the same column", async () => {
		const service = makeService();
		service.listTasks.mockResolvedValue([makeTask({ id: "t1" })]);

		const { result } = renderHook(() => useProjectBoard("p1", service));
		await waitFor(() => expect(result.current.boardStatus).toBe("ready"));

		await act(async () => {
			await result.current.moveTask("t1", "pending", "pending");
		});

		expect(service.updateTaskStatus).not.toHaveBeenCalled();
		expect(result.current.columns[0].tasks.map((task) => task.id)).toEqual([
			"t1",
		]);
	});

	it("is a no-op when dropping on the overdue column", async () => {
		const service = makeService();
		service.listTasks.mockResolvedValue([makeTask({ id: "t1" })]);

		const { result } = renderHook(() => useProjectBoard("p1", service));
		await waitFor(() => expect(result.current.boardStatus).toBe("ready"));

		await act(async () => {
			await result.current.moveTask("t1", "pending", "overdue");
		});

		expect(service.updateTaskStatus).not.toHaveBeenCalled();
		expect(result.current.columns[0].tasks.map((task) => task.id)).toEqual([
			"t1",
		]);
	});

	it("is a no-op for an unknown task id", async () => {
		const service = makeService();
		const { result } = renderHook(() => useProjectBoard("p1", service));
		await waitFor(() => expect(result.current.boardStatus).toBe("ready"));

		await act(async () => {
			await result.current.moveTask("missing", "pending", "completed");
		});

		expect(service.updateTaskStatus).not.toHaveBeenCalled();
	});

	it("rolls back to the original column and raises an error toast on failure", async () => {
		const service = makeService();
		service.listTasks.mockResolvedValue([
			makeTask({ id: "t1" }),
			makeTask({ id: "t2", statusKey: "in_progress", statusLabel: "En Progreso" }),
		]);
		service.updateTaskStatus.mockRejectedValue(
			new TasksError("network", "Sin conexión", 0),
		);

		const { result } = renderHook(() => useProjectBoard("p1", service));
		await waitFor(() => expect(result.current.boardStatus).toBe("ready"));

		await act(async () => {
			await result.current.moveTask("t1", "pending", "completed");
		});

		// Rollback: la tarea vuelve a Pendiente y la otra columna no cambia.
		expect(result.current.columns[0].tasks.map((task) => task.id)).toEqual([
			"t1",
		]);
		expect(result.current.columns[2].tasks).toEqual([]);
		expect(result.current.tasks[0].statusKey).toBe("pending");
		expect(result.current.tasks[0].statusLabel).toBe("Pendiente");
		expect(result.current.toast).toEqual({
			message: "No se pudo mover la tarea",
			type: "error",
		});
	});

	it("preserves assignedToName and statusColor when updateTaskStatus omits them", async () => {
		const service = makeService();
		service.listTasks.mockResolvedValue([
			makeTask({
				id: "t1",
				assignedTo: "u1",
				assignedToName: "Ada Lovelace",
				statusColor: "#94A3B8",
			}),
		]);
		service.updateTaskStatus.mockResolvedValue(
			makeTask({
				id: "t1",
				statusLabel: "En Progreso",
				statusKey: "in_progress",
				statusColor: null,
				assignedTo: "u1",
				assignedToName: null,
			}),
		);

		const { result } = renderHook(() => useProjectBoard("p1", service));
		await waitFor(() => expect(result.current.boardStatus).toBe("ready"));

		await act(async () => {
			await result.current.moveTask("t1", "pending", "in_progress");
		});

		expect(result.current.tasks[0].statusKey).toBe("in_progress");
		expect(result.current.tasks[0].assignedToName).toBe("Ada Lovelace");
		expect(result.current.tasks[0].statusColor).toBe("#94A3B8");
	});
});
