import {
	cleanup,
	fireEvent,
	render,
	screen,
	waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { MobileTaskBoard } from "#/components/tasks/mobile-task-board";
import type { Task } from "#/lib/tasks/types";

afterEach(() => {
	cleanup();
});

function makeTask(overrides: Partial<Task>): Task {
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

describe("MobileTaskBoard", () => {
	it("muestra las tareas del tab activo y cambia de tab al pulsarlo", async () => {
		const onMoveTask = vi.fn().mockResolvedValue(undefined);
		const onOpenDetails = vi.fn();
		render(
			<MobileTaskBoard
				tasks={[
					makeTask({ id: "t1", title: "Pendiente uno", statusKey: "pending" }),
					makeTask({ id: "t2", title: "En curso", statusKey: "in_progress" }),
				]}
				onOpenDetails={onOpenDetails}
				onMoveTask={onMoveTask}
			/>,
		);

		expect(screen.getByText("Pendiente uno")).toBeTruthy();
		expect(screen.queryByText("En curso")).toBeNull();
		expect(screen.getByText("Desliza para cambiar de estado")).toBeTruthy();

		fireEvent.click(screen.getByRole("tab", { name: /En Progreso/ }));

		expect(screen.getByText("En curso")).toBeTruthy();
		await waitFor(() => {
			expect(screen.queryByText("Pendiente uno")).toBeNull();
		});
		fireEvent.click(screen.getByText("En curso"));
		expect(onOpenDetails).toHaveBeenCalledWith(
			expect.objectContaining({ id: "t2" }),
		);
	});
});
