import { describe, expect, it } from "vitest";

import {
	buildKanbanColumns,
	computeTaskProgress,
	mapBackendProjectDetail,
	mapBackendTask,
	mapStatusKey,
	STATUS_KEY_TO_LABEL,
} from "#/lib/tasks/mappers";
import type { BackendProjectDetail, BackendTask } from "#/lib/tasks/types";

function makeBackendTask(overrides: Partial<BackendTask> = {}): BackendTask {
	return {
		id: "t1",
		proyecto_id: "p1",
		titulo: "Tarea base",
		descripcion: "Descripción",
		estado: "Pendiente",
		id_estado: 1,
		color_estado: "#94A3B8",
		asignado_a: null,
		asignado_a_nombre: null,
		fecha_limite: null,
		creado_en: "2026-06-01",
		...overrides,
	};
}

const makeBackendDetail = (
	overrides: Partial<BackendProjectDetail> = {},
): BackendProjectDetail => ({
	id: "p1",
	nombre: "Proyecto base",
	descripcion: "Descripción",
	creadorId: "Ada Lovelace",
	estado: "active",
	creadoEn: "2026-06-01",
	actualizadoEn: "2026-06-02",
	miembros: [
		{
			id: "m1",
			nombre: "Ada Lovelace",
			email: "ada@worklyst.dev",
			rol: "admin",
			fechaUnion: "2026-06-01",
		},
	],
	totalTareas: 5,
	tareasCompletadas: 2,
	...overrides,
});

describe("mapStatusKey", () => {
	it.each([
		["Pendiente", "pending"],
		["En Progreso", "in_progress"],
		["Completada", "completed"],
		["Vencida", "overdue"],
	])('maps "%s" to "%s"', (label, expected) => {
		expect(mapStatusKey(label)).toBe(expected);
	});

	it.each([
		["pendiente", "pending"],
		["en_progreso", "in_progress"],
		["en progreso", "in_progress"],
		["completada", "completed"],
		["vencida", "overdue"],
	])('maps the lowercase variant "%s" to "%s"', (label, expected) => {
		expect(mapStatusKey(label)).toBe(expected);
	});

	it("falls back to pending for an unknown label", () => {
		expect(mapStatusKey("Estado inventado")).toBe("pending");
	});
});

describe("STATUS_KEY_TO_LABEL", () => {
	it("round-trips with mapStatusKey for every column key", () => {
		const keys = ["pending", "in_progress", "completed", "overdue"] as const;
		for (const key of keys) {
			expect(mapStatusKey(STATUS_KEY_TO_LABEL[key])).toBe(key);
		}
	});

	it("uses the canonical labels the backend expects", () => {
		expect(STATUS_KEY_TO_LABEL).toEqual({
			pending: "Pendiente",
			in_progress: "En Progreso",
			completed: "Completada",
			overdue: "Vencida",
		});
	});
});

describe("mapBackendTask", () => {
	it("transforms every field of the contract", () => {
		const raw = makeBackendTask({
			id: "t9",
			proyecto_id: "p2",
			titulo: "Revisar diseño",
			estado: "En Progreso",
			color_estado: "#3B82F6",
			asignado_a: "u1",
			asignado_a_nombre: "Ada Lovelace",
			fecha_limite: "2026-07-01",
			creado_en: "2026-06-10",
		});

		expect(mapBackendTask(raw)).toEqual({
			id: "t9",
			projectId: "p2",
			title: "Revisar diseño",
			description: "Descripción",
			statusLabel: "En Progreso",
			statusKey: "in_progress",
			statusColor: "#3B82F6",
			assignedTo: "u1",
			assignedToName: "Ada Lovelace",
			dueDate: "2026-07-01",
			createdAt: "2026-06-10",
			isOverdue: false,
		});
	});

	it("normalizes optional and null fields to null", () => {
		const raw = makeBackendTask({
			color_estado: undefined,
			asignado_a_nombre: undefined,
			descripcion: null,
		});

		const task = mapBackendTask(raw);
		expect(task.statusColor).toBeNull();
		expect(task.assignedToName).toBeNull();
		expect(task.description).toBeNull();
	});
});

describe("mapBackendProjectDetail", () => {
	it("keeps every field as-is in the UI model", () => {
		const raw = makeBackendDetail();
		expect(mapBackendProjectDetail(raw)).toEqual({
			id: "p1",
			nombre: "Proyecto base",
			descripcion: "Descripción",
			estado: "active",
			creadorId: "Ada Lovelace",
			creadoEn: "2026-06-01",
			actualizadoEn: "2026-06-02",
			miembros: raw.miembros,
			totalTareas: 5,
			tareasCompletadas: 2,
		});
	});

	it("maps a null description and a finished state", () => {
		const raw = makeBackendDetail({ descripcion: null, estado: "finished" });
		const detail = mapBackendProjectDetail(raw);
		expect(detail.descripcion).toBeNull();
		expect(detail.estado).toBe("finished");
	});
});

describe("buildKanbanColumns", () => {
	it("always returns the four columns in order", () => {
		const columns = buildKanbanColumns([]);
		expect(columns.map((column) => column.key)).toEqual([
			"pending",
			"in_progress",
			"completed",
			"overdue",
		]);
		expect(columns.map((column) => column.label)).toEqual([
			"Pendiente",
			"En Progreso",
			"Completada",
			"Vencida",
		]);
	});

	it("gives every column a fallback color", () => {
		for (const column of buildKanbanColumns([])) {
			expect(column.color).toMatch(/^#[0-9A-F]{6}$/i);
		}
	});

	it("groups tasks by status key and keeps empty arrays for empty columns", () => {
		const tasks = [
			mapBackendTask(makeBackendTask({ id: "a", estado: "Pendiente" })),
			mapBackendTask(makeBackendTask({ id: "b", estado: "En Progreso" })),
			mapBackendTask(makeBackendTask({ id: "c", estado: "En Progreso" })),
			mapBackendTask(makeBackendTask({ id: "d", estado: "Completada" })),
		];

		const columns = buildKanbanColumns(tasks);
		expect(columns.map((column) => column.tasks.map((task) => task.id))).toEqual([
			["a"],
			["b", "c"],
			["d"],
			[],
		]);
	});

	it("routes unknown status labels into the pending column", () => {
		const task = mapBackendTask(
			makeBackendTask({ id: "x", estado: "Desconocido" }),
		);
		const columns = buildKanbanColumns([task]);
		expect(columns[0]?.tasks.map((item) => item.id)).toEqual(["x"]);
	});

	it("sorts tasks within each column by createdAt DESC (most recent first)", () => {
		const tasks = [
			mapBackendTask(
				makeBackendTask({
					id: "old",
					estado: "Pendiente",
					creado_en: "2026-01-01T00:00:00Z",
				}),
			),
			mapBackendTask(
				makeBackendTask({
					id: "newest",
					estado: "Pendiente",
					creado_en: "2026-06-15T00:00:00Z",
				}),
			),
			mapBackendTask(
				makeBackendTask({
					id: "mid",
					estado: "Pendiente",
					creado_en: "2026-03-10T00:00:00Z",
				}),
			),
		];

		const columns = buildKanbanColumns(tasks);
		const pendingIds = columns[0]?.tasks.map((task) => task.id);
		expect(pendingIds).toEqual(["newest", "mid", "old"]);
	});
});

describe("computeTaskProgress", () => {
	it("returns zeros for an empty board", () => {
		expect(computeTaskProgress([])).toEqual({
			completed: 0,
			total: 0,
			percent: 0,
		});
	});

	it("counts only completed tasks as completed", () => {
		const tasks = [
			mapBackendTask(makeBackendTask({ id: "a", estado: "Completada" })),
			mapBackendTask(makeBackendTask({ id: "b", estado: "Completada" })),
			mapBackendTask(makeBackendTask({ id: "c", estado: "Pendiente" })),
			mapBackendTask(makeBackendTask({ id: "d", estado: "En Progreso" })),
			mapBackendTask(makeBackendTask({ id: "e", estado: "Vencida" })),
		];

		expect(computeTaskProgress(tasks)).toEqual({
			completed: 2,
			total: 5,
			percent: 40,
		});
	});

	it("rounds the percent to the nearest integer", () => {
		const oneOfThree = [
			mapBackendTask(makeBackendTask({ id: "a", estado: "Completada" })),
			mapBackendTask(makeBackendTask({ id: "b", estado: "Pendiente" })),
			mapBackendTask(makeBackendTask({ id: "c", estado: "Pendiente" })),
		];
		expect(computeTaskProgress(oneOfThree).percent).toBe(33);

		const twoOfThree = [
			mapBackendTask(makeBackendTask({ id: "a", estado: "Completada" })),
			mapBackendTask(makeBackendTask({ id: "b", estado: "Completada" })),
			mapBackendTask(makeBackendTask({ id: "c", estado: "Pendiente" })),
		];
		expect(computeTaskProgress(twoOfThree).percent).toBe(67);
	});

	it("reflects optimistic tasks immediately", () => {
		// Esto refleja el update optimista del hook useProjectBoard: crear
		// añade la tarea al array vivo y mover cambia statusKey al vuelo,
		// con rollback solo si el backend falla.
		const board = [
			mapBackendTask(makeBackendTask({ id: "a", estado: "Pendiente" })),
			mapBackendTask(makeBackendTask({ id: "b", estado: "Pendiente" })),
		];
		expect(computeTaskProgress(board)).toEqual({
			completed: 0,
			total: 2,
			percent: 0,
		});

		// La tarea "a" se mueve a "Completada" (nuevo objeto con el estado
		// actualizado) y se añade una tarea nueva optimista.
		const movedBoard = [
			mapBackendTask(makeBackendTask({ id: "a", estado: "Completada" })),
			mapBackendTask(makeBackendTask({ id: "b", estado: "Pendiente" })),
			mapBackendTask(makeBackendTask({ id: "c", estado: "Pendiente" })),
		];
		expect(computeTaskProgress(movedBoard)).toEqual({
			completed: 1,
			total: 3,
			percent: 33,
		});
	});
});
