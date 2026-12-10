import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { TaskList } from "#/components/tasks/task-list";
import type { KanbanColumn as KanbanColumnType, Task } from "#/lib/tasks/types";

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
		assignedToName: "Ada Lovelace",
		dueDate: null,
		createdAt: "2026-06-01",
		...overrides,
	};
}

function makeColumn(
	key: KanbanColumnType["key"],
	tasks: Task[] = [],
): KanbanColumnType {
	const labels: Record<KanbanColumnType["key"], string> = {
		pending: "Pendiente",
		in_progress: "En Progreso",
		completed: "Completada",
		overdue: "Vencida",
	};
	const colors: Record<KanbanColumnType["key"], string> = {
		pending: "#94A3B8",
		in_progress: "#3B82F6",
		completed: "#22C55E",
		overdue: "#EF4444",
	};
	return { key, label: labels[key], color: colors[key], tasks };
}

describe("TaskList", () => {
	it("renders the three column headers", () => {
		render(<TaskList columns={[makeColumn("pending", [makeTask()])]} />);

		expect(screen.getByText("Tarea")).toBeTruthy();
		expect(screen.getByText("Descripción")).toBeTruthy();
		expect(screen.getByText("Asignado")).toBeTruthy();
	});

	it("renders each status section with its label and count", () => {
		const { container } = render(
			<TaskList
				columns={[
					makeColumn("pending", [makeTask(), makeTask({ id: "t2" })]),
					makeColumn("in_progress", [
						makeTask({ id: "t3", statusKey: "in_progress", statusLabel: "En Progreso" }),
					]),
				]}
			/>,
		);

		expect(screen.getByText("Pendiente")).toBeTruthy();
		expect(screen.getByText("En Progreso")).toBeTruthy();

		// Cada contador vive dentro de su propia sección de estado.
		const counts = screen.getAllByTestId("task-list-count");
		expect(counts).toHaveLength(2);
		expect(counts[0].textContent).toBe("· 2");
		expect(counts[1].textContent).toBe("· 1");

		const pendingSection = container.querySelector<HTMLElement>(
			'[data-testid="task-list-section"][data-status="pending"]',
		);
		if (!pendingSection) {
			throw new Error("La sección pending no se renderizó");
		}
		expect(within(pendingSection).getByTestId("task-list-count").textContent).toBe(
			"· 2",
		);
	});

	it("renders task rows with title, description and assignee", () => {
		render(
			<TaskList
				columns={[
					makeColumn("pending", [
						makeTask({
							title: "Tarea con todo",
							description: "Detalle de la tarea",
							assignedToName: "Ada Lovelace",
						}),
					]),
				]}
			/>,
		);

		expect(screen.getByText("Tarea con todo")).toBeTruthy();
		expect(screen.getByText("Detalle de la tarea")).toBeTruthy();
		expect(screen.getByText("Ada Lovelace")).toBeTruthy();
	});

	it("shows a dash and Sin asignar when a task lacks description and assignee", () => {
		render(
			<TaskList
				columns={[
					makeColumn("pending", [
						makeTask({ description: null, assignedToName: null }),
					]),
				]}
			/>,
		);

		expect(screen.getByText("—")).toBeTruthy();
		expect(screen.getByText("Sin asignar")).toBeTruthy();
	});

	it("renders empty sections without rows", () => {
		const { container } = render(
			<TaskList columns={[makeColumn("completed", [])]} />,
		);

		const completedSection = container.querySelector<HTMLElement>(
			'[data-testid="task-list-section"][data-status="completed"]',
		);
		if (!completedSection) {
			throw new Error("La sección completed no se renderizó");
		}

		expect(completedSection).toBeTruthy();
		expect(
			completedSection.querySelectorAll('[data-testid="task-list-row"]'),
		).toHaveLength(0);
		expect(screen.getByTestId("task-list-count").textContent).toBe("· 0");
	});
});
