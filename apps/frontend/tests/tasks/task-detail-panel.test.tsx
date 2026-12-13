import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { TaskDetailPanel } from "#/components/tasks/task-detail-panel";
import type { Member, Task } from "#/lib/tasks/types";

const task: Task = {
	id: "t1",
	projectId: "p1",
	title: "Preparar entrega",
	description: "Revisar el contenido y coordinar con el equipo.",
	statusLabel: "Pendiente",
	statusKey: "pending",
	statusColor: null,
	assignedTo: "u1",
	assignedToName: "Ada Lovelace",
	dueDate: "2026-07-01",
	createdAt: "2026-06-01",
};

const members: Member[] = [
	{
		id: "u1",
		nombre: "Ada Lovelace",
		email: "ada@example.com",
		rol: "member",
		fechaUnion: "2026-06-01",
	},
	{
		id: "u2",
		nombre: "Grace Hopper",
		email: "grace@example.com",
		rol: "member",
		fechaUnion: "2026-06-01",
	},
];

afterEach(() => {
	cleanup();
	document.body.style.overflow = "";
});

describe("TaskDetailPanel", () => {
	it("shows the full description and task metadata", () => {
		render(
			<TaskDetailPanel
				task={task}
				projectName="Proyecto Aurora"
				members={members}
				saveFeedback={null}
				onClose={vi.fn()}
				onSave={vi.fn().mockResolvedValue(undefined)}
				onClearSaveFeedback={vi.fn()}
			/>,
		);

		expect(screen.getByRole("dialog")).toBeTruthy();
		expect(screen.getByText("Proyecto Aurora")).toBeTruthy();
		expect(screen.getByRole("heading", { name: "Preparar entrega" })).toBeTruthy();
		expect(
			screen.getByText("Revisar el contenido y coordinar con el equipo."),
		).toBeTruthy();
		expect(screen.getByText("Ada Lovelace")).toBeTruthy();
		expect(screen.getByText("Fecha límite")).toBeTruthy();
	});

	it("edits supported fields and submits them to the save callback", async () => {
		const onSave = vi.fn().mockResolvedValue(undefined);
		render(
			<TaskDetailPanel
				task={task}
				projectName="Proyecto Aurora"
				members={members}
				saveFeedback={null}
				onClose={vi.fn()}
				onSave={onSave}
				onClearSaveFeedback={vi.fn()}
			/>,
		);

		fireEvent.click(screen.getByRole("button", { name: "Editar" }));
		fireEvent.change(screen.getByLabelText("Título"), {
			target: { value: "Entrega revisada" },
		});
		fireEvent.change(screen.getByLabelText("Descripción"), {
			target: { value: "Nueva descripción" },
		});
		fireEvent.click(screen.getByLabelText("Estado"));
		fireEvent.click(screen.getByRole("option", { name: "En progreso" }));
		fireEvent.click(screen.getByLabelText("Asignado a"));
		fireEvent.click(screen.getByRole("option", { name: "Grace Hopper" }));
		fireEvent.change(screen.getByLabelText("Fecha límite"), {
			target: { value: "2026-07-15" },
		});

		const form = document.getElementById("task-detail-form");
		if (!(form instanceof HTMLFormElement)) {
			throw new Error("No se encontró el formulario de detalles");
		}
		fireEvent.submit(form);

		await waitFor(() => {
			expect(onSave).toHaveBeenCalledWith("t1", {
				title: "Entrega revisada",
				description: "Nueva descripción",
				statusKey: "in_progress",
				assignedTo: "u2",
				dueDate: "2026-07-15",
			});
		});
	});

	it("closes from Escape", () => {
		const onClose = vi.fn();
		render(
			<TaskDetailPanel
				task={task}
				projectName="Proyecto Aurora"
				members={members}
				saveFeedback={null}
				onClose={onClose}
				onSave={vi.fn().mockResolvedValue(undefined)}
				onClearSaveFeedback={vi.fn()}
			/>,
		);

		fireEvent.keyDown(document, { key: "Escape" });

		expect(onClose).toHaveBeenCalledOnce();
	});

	it("renders nothing when no task is selected", () => {
		render(
			<TaskDetailPanel
				task={null}
				projectName="Proyecto Aurora"
				members={members}
				saveFeedback={null}
				onClose={vi.fn()}
				onSave={vi.fn().mockResolvedValue(undefined)}
				onClearSaveFeedback={vi.fn()}
			/>,
		);

		expect(screen.queryByRole("dialog")).toBeNull();
	});
});
