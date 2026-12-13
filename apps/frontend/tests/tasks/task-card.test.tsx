import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, type Mock, vi } from "vitest";

import { TaskCard } from "#/components/tasks/task-card";
import {
	DRAG_TASK_ID_TYPE,
	DRAG_TASK_STATUS_TYPE,
} from "#/lib/tasks/dnd";
import type { Task } from "#/lib/tasks/types";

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

function renderCard(
	overrides: { task?: Partial<Task>; canDrag?: boolean } = {},
) {
	const onMoveTask: Mock = vi.fn().mockResolvedValue(undefined);
	const onOpenDetails: Mock = vi.fn();
	const { container } = render(
		<TaskCard
			task={makeTask(overrides.task)}
			columnColor="#94A3B8"
			canDrag={overrides.canDrag ?? true}
			onOpenDetails={onOpenDetails}
			onMoveTask={onMoveTask}
		/>,
	);
	const card = container.querySelector<HTMLElement>('[data-testid="task-card"]');
	if (!card) {
		throw new Error("TaskCard no se renderizó");
	}
	return { card, onMoveTask, onOpenDetails };
}

afterEach(() => {
	cleanup();
});

describe("TaskCard", () => {
	it("renders the title, the assignee and its own task identifiers", () => {
		const { card } = renderCard();

		expect(screen.getByText("Tarea base")).toBeTruthy();
		expect(screen.getByTestId("task-assignee").textContent).toContain(
			"Ada Lovelace",
		);
		expect(card.dataset.taskId).toBe("t1");
		expect(card.dataset.status).toBe("pending");
		expect(card.getAttribute("draggable")).toBe("true");
	});

	it("opens task details by click and keyboard", () => {
		const { card, onOpenDetails } = renderCard();

		fireEvent.click(card);
		expect(onOpenDetails).toHaveBeenLastCalledWith(
			expect.objectContaining({ id: "t1" }),
		);

		fireEvent.keyDown(card, { key: "Enter" });
		expect(onOpenDetails).toHaveBeenCalledTimes(2);
	});

	it("does not mistake a drag for a click", () => {
		const { card, onOpenDetails } = renderCard();

		fireEvent.dragStart(card, { dataTransfer: makeDataTransfer() });
		fireEvent.dragEnd(card);
		fireEvent.click(card);

		expect(onOpenDetails).not.toHaveBeenCalled();
	});

	it("hides the due date when the task has none", () => {
		renderCard();
		expect(screen.queryByTestId("task-due-date")).toBeNull();
	});

	it("is not draggable and keeps no drag cursor on the overdue column", () => {
		const { card } = renderCard({ canDrag: false });

		expect(card.getAttribute("draggable")).toBe("false");
		expect(card.className).not.toContain("cursor-grab");
	});

	it("stores the task id and origin status in the dataTransfer on drag start", () => {
		const { card } = renderCard({
			task: { id: "t9", statusKey: "in_progress", statusLabel: "En Progreso" },
		});
		const dataTransfer = makeDataTransfer();

		fireEvent.dragStart(card, { dataTransfer });

		expect(dataTransfer.getData(DRAG_TASK_ID_TYPE)).toBe("t9");
		expect(dataTransfer.getData(DRAG_TASK_STATUS_TYPE)).toBe("in_progress");
		expect(dataTransfer.effectAllowed).toBe("move");
		// Feedback visual: la tarjeta pierde opacidad mientras se arrastra.
		expect(card.className).toContain("opacity-40");
	});

	it("clears the dragging feedback on drag end", () => {
		const { card } = renderCard();
		fireEvent.dragStart(card, { dataTransfer: makeDataTransfer() });
		expect(card.className).toContain("opacity-40");

		fireEvent.dragEnd(card);
		expect(card.className).not.toContain("opacity-40");
	});

	it("does not start a drag for a non-draggable card", () => {
		const { card } = renderCard({ canDrag: false });

		fireEvent.dragStart(card, { dataTransfer: makeDataTransfer() });

		expect(card.className).not.toContain("opacity-40");
	});

	it("calls onMoveTask when a touch drag ends over another column", () => {
		const { card, onMoveTask } = renderCard({
			task: { id: "t7", statusKey: "pending" },
		});

		// Columna destino localizable: se stubbea `elementFromPoint` (ausente en
		// jsdom) para que devuelva la columna simulada bajo el "dedo". La tarjeta
		// se queda donde está: si saliera del contenedor React, perdería sus
		// eventos sintéticos.
		const column = document.createElement("section");
		column.setAttribute("data-drop-column", "in_progress");
		const elementFromPoint = vi.fn(() => column);
		Object.defineProperty(document, "elementFromPoint", {
			configurable: true,
			writable: true,
			value: elementFromPoint,
		});

		fireEvent.touchStart(card, {
			touches: [{ clientX: 10, clientY: 10, identifier: 1 }],
		});

		// Retención: al superar el umbral de movimiento se activa el drag.
		fireEvent.touchMove(document, {
			touches: [{ clientX: 60, clientY: 60, identifier: 1 }],
		});

		expect(column.getAttribute("data-drag-over")).toBe("true");
		expect(card.className).toContain("opacity-40");

		fireEvent.touchEnd(document, { touches: [] });

		expect(onMoveTask).toHaveBeenCalledWith("t7", "pending", "in_progress");
		expect(column.getAttribute("data-drag-over")).toBeNull();
		expect(card.className).not.toContain("opacity-40");

		// Restaurar el stub para no contaminar otros tests.
		Object.defineProperty(document, "elementFromPoint", {
			configurable: true,
			writable: true,
			value: undefined,
		});
	});

	it("does not move on a plain tap without dragging (touch)", () => {
		const { card, onMoveTask } = renderCard();

		fireEvent.touchStart(card, {
			touches: [{ clientX: 10, clientY: 10, identifier: 1 }],
		});
		fireEvent.touchEnd(document, { touches: [] });

		expect(onMoveTask).not.toHaveBeenCalled();
	});

	it("ignores overdue as a touch drop target", () => {
		const { card, onMoveTask } = renderCard({
			task: { id: "t7", statusKey: "pending" },
		});

		const column = document.createElement("section");
		column.setAttribute("data-drop-column", "overdue");
		const elementFromPoint = vi.fn(() => column);
		Object.defineProperty(document, "elementFromPoint", {
			configurable: true,
			writable: true,
			value: elementFromPoint,
		});

		fireEvent.touchStart(card, {
			touches: [{ clientX: 10, clientY: 10, identifier: 1 }],
		});
		fireEvent.touchMove(document, {
			touches: [{ clientX: 60, clientY: 60, identifier: 1 }],
		});

		// Vencida no se marca como destino válido.
		expect(column.getAttribute("data-drag-over")).toBeNull();

		fireEvent.touchEnd(document, { touches: [] });
		expect(onMoveTask).not.toHaveBeenCalled();

		// Restaurar el stub para no contaminar otros tests.
		Object.defineProperty(document, "elementFromPoint", {
			configurable: true,
			writable: true,
			value: undefined,
		});
	});
});
