import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, type Mock, vi } from "vitest";

import { KanbanColumn } from "#/components/tasks/kanban-column";
import {
	DRAG_TASK_ID_TYPE,
	DRAG_TASK_STATUS_TYPE,
} from "#/lib/tasks/dnd";
import type { KanbanColumn as KanbanColumnType, Task } from "#/lib/tasks/types";

/** dataTransfer de jsdom no existe: stub mínimo para los eventos de drag. */
function makeDataTransfer() {
	const store = new Map<string, string>();
	return {
		dropEffect: "none",
		effectAllowed: "uninitialized",
		getData: (type: string) => store.get(type) ?? "",
		setData: (type: string, value: string) => {
			store.set(type, value);
		},
		setDragImage: vi.fn(),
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
		assignedToName: "Ada Lovelace",
		dueDate: null,
		createdAt: "2026-06-01",
		...overrides,
	};
}

function makeColumn(key: KanbanColumnType["key"], tasks: Task[] = []): KanbanColumnType {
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

function renderColumn(
	column: KanbanColumnType,
	onMoveTask: Mock = vi.fn().mockResolvedValue(undefined),
) {
	const onOpenDetails = vi.fn();
	const { container } = render(
		<KanbanColumn
			column={column}
			onOpenDetails={onOpenDetails}
			onMoveTask={onMoveTask}
		/>,
	);
	const section = container.querySelector<HTMLElement>(
		'[data-testid="kanban-column"]',
	);
	if (!section) {
		throw new Error("KanbanColumn no se renderizó");
	}
	return { section, onMoveTask, onOpenDetails };
}

describe("KanbanColumn", () => {
	it("renders the label, the count and its task cards", () => {
		renderColumn(makeColumn("pending", [makeTask()]));

		expect(screen.getByText("Pendiente")).toBeTruthy();
		expect(screen.getByTestId("column-count").textContent).toBe("1");
		expect(screen.getByTestId("task-card")).toBeTruthy();
		expect(screen.queryByTestId("column-empty-state")).toBeNull();
	});

	it("shows a drop hint when a task column is empty", () => {
		const { section } = renderColumn(makeColumn("in_progress"));

		expect(screen.getByTestId("column-empty-state").textContent).toBe(
			"Suelta una tarea aquí",
		);
		expect(section.dataset.empty).toBe("true");
		expect(section.className).toContain("min-h-52");
	});

	it("shows a non-droppable empty message for overdue tasks", () => {
		const { section } = renderColumn(makeColumn("overdue"));

		expect(screen.getByTestId("column-empty-state").textContent).toBe(
			"Sin tareas vencidas",
		);
		expect(section.className).toContain("min-h-40");
		expect(section.className).not.toContain("min-h-52");
	});

	it("marks a valid column as a drop target during the drag", () => {
		const { section } = renderColumn(makeColumn("in_progress"));

		fireEvent.dragOver(section, { dataTransfer: makeDataTransfer() });

		expect(section.getAttribute("data-drag-over")).toBe("true");
	});

	it("clears the highlight when the drag leaves the column", () => {
		const { section } = renderColumn(makeColumn("in_progress"));

		fireEvent.dragOver(section, { dataTransfer: makeDataTransfer() });
		expect(section.getAttribute("data-drag-over")).toBe("true");

		// jsdom no tiene DragEvent: se construye el evento a mano para que
		// `relatedTarget` llegue al handler (fuera de la columna).
		const dragLeave = new Event("dragleave", { bubbles: true });
		Object.defineProperty(dragLeave, "relatedTarget", {
			value: document.body,
		});
		fireEvent(section, dragLeave);
		expect(section.getAttribute("data-drag-over")).toBeNull();
	});

	it("keeps the highlight while moving across its own children", () => {
		const { section } = renderColumn(
			makeColumn("in_progress", [makeTask({ statusKey: "in_progress", statusLabel: "En Progreso" })]),
		);
		const card = screen.getByTestId("task-card");

		fireEvent.dragOver(section, { dataTransfer: makeDataTransfer() });
		// Entrar en una tarjeta hija no cuenta como salida de la columna.
		const dragLeave = new Event("dragleave", { bubbles: true });
		Object.defineProperty(dragLeave, "relatedTarget", { value: card });
		fireEvent(section, dragLeave);

		expect(section.getAttribute("data-drag-over")).toBe("true");
	});

	it("calls onMoveTask with the drop data on drop", () => {
		const { section, onMoveTask } = renderColumn(makeColumn("completed"));
		const dataTransfer = makeDataTransfer();
		dataTransfer.setData(DRAG_TASK_ID_TYPE, "t9");
		dataTransfer.setData(DRAG_TASK_STATUS_TYPE, "pending");

		fireEvent.drop(section, { dataTransfer });

		expect(onMoveTask).toHaveBeenCalledWith("t9", "pending", "completed");
		// El highlight se limpia al soltar.
		expect(section.getAttribute("data-drag-over")).toBeNull();
	});

	it("ignores drops without task data in the dataTransfer", () => {
		const { section, onMoveTask } = renderColumn(makeColumn("completed"));

		fireEvent.drop(section, { dataTransfer: makeDataTransfer() });

		expect(onMoveTask).not.toHaveBeenCalled();
	});

	it("ignores drops on the overdue column", () => {
		const { section, onMoveTask } = renderColumn(makeColumn("overdue"));
		const dataTransfer = makeDataTransfer();
		dataTransfer.setData(DRAG_TASK_ID_TYPE, "t9");
		dataTransfer.setData(DRAG_TASK_STATUS_TYPE, "pending");

		fireEvent.dragOver(section, { dataTransfer });
		fireEvent.drop(section, { dataTransfer });

		// Vencida es de solo lectura: sin highlight y sin movimiento.
		expect(section.getAttribute("data-drag-over")).toBeNull();
		expect(onMoveTask).not.toHaveBeenCalled();
	});
});
