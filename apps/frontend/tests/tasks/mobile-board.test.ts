import { describe, expect, it } from "vitest";

import {
	getMobileTabKey,
	getSwipeTarget,
	groupTasksByMobileTab,
	resolveSwipeDirection,
	SWIPE_THRESHOLD_PX,
} from "#/lib/tasks/mobile-board";
import type { Task, TaskStatusKey } from "#/lib/tasks/types";

function makeTask(id: string, statusKey: TaskStatusKey, createdAt: string): Task {
	return {
		id,
		projectId: "p1",
		title: `Tarea ${id}`,
		description: null,
		statusLabel: statusKey,
		statusKey,
		statusColor: null,
		assignedTo: null,
		assignedToName: null,
		dueDate: null,
		createdAt,
	};
}

describe("mobile-board", () => {
	it("agrupa las vencidas en Pendiente y ordena por creación descendente", () => {
		const groups = groupTasksByMobileTab([
			makeTask("a", "pending", "2026-06-01"),
			makeTask("b", "overdue", "2026-06-03"),
			makeTask("c", "in_progress", "2026-06-02"),
			makeTask("d", "completed", "2026-06-04"),
		]);

		expect(getMobileTabKey("overdue")).toBe("pending");
		expect(groups.pending.map((task) => task.id)).toEqual(["b", "a"]);
		expect(groups.in_progress.map((task) => task.id)).toEqual(["c"]);
		expect(groups.completed.map((task) => task.id)).toEqual(["d"]);
	});

	it("resuelve la dirección del swipe solo por encima del umbral", () => {
		expect(resolveSwipeDirection(SWIPE_THRESHOLD_PX)).toBe("next");
		expect(resolveSwipeDirection(-SWIPE_THRESHOLD_PX)).toBe("prev");
		expect(resolveSwipeDirection(SWIPE_THRESHOLD_PX - 1)).toBeNull();
	});

	it("devuelve el estado vecino o null en los extremos", () => {
		expect(getSwipeTarget("pending", "next")).toBe("in_progress");
		expect(getSwipeTarget("completed", "prev")).toBe("in_progress");
		expect(getSwipeTarget("pending", "prev")).toBeNull();
		expect(getSwipeTarget("completed", "next")).toBeNull();
	});
});
