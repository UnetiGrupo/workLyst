import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { TaskFormModal } from "#/components/tasks/task-form-modal";
import type { TaskFormValues } from "#/components/tasks/task-form-modal";

interface Member {
	id: string;
	nombre: string;
	email?: string;
}

function makeMembers(): Array<Member> {
	return [
		{ id: "m1", nombre: "Ana García", email: "ana@worklyst.dev" },
		{ id: "m2", nombre: "Bruno Díaz", email: "bruno@worklyst.dev" },
	];
}

interface ModalProps {
	open?: boolean;
	projectName?: string;
	projectStatus?: string;
	members?: Array<Member>;
	pending?: boolean;
	error?: string | null;
	onSubmit?: (values: TaskFormValues) => void;
	onClose?: () => void;
}

function renderModal(props: ModalProps = {}) {
	const onSubmit = props.onSubmit ?? vi.fn();
	const onClose = props.onClose ?? vi.fn();
	render(
		<TaskFormModal
			open={props.open ?? true}
			projectName={props.projectName ?? "Plataforma de pagos"}
			projectStatus={props.projectStatus ?? "active"}
			members={props.members ?? makeMembers()}
			pending={props.pending ?? false}
			error={props.error ?? null}
			onSubmit={onSubmit}
			onClose={onClose}
		/>,
	);
	return { onSubmit, onClose };
}

function titleInput() {
	return screen.getByLabelText("Título") as HTMLInputElement;
}

function descriptionInput() {
	return screen.getByLabelText("Descripción") as HTMLTextAreaElement;
}

function memberSearchInput() {
	return screen.getByPlaceholderText(
		"Buscar miembro por nombre o correo...",
	) as HTMLInputElement;
}

// El botón X del header no tiene accessible name: se localiza por estructura.
function closeButton() {
	const dialog = screen.getByRole("dialog", { name: "Nueva Tarea" });
	const button = dialog.querySelector("header button");
	if (!button) throw new Error("Botón X no encontrado");
	return button as HTMLButtonElement;
}

afterEach(() => {
	cleanup();
	vi.restoreAllMocks();
});

describe("TaskFormModal visibility", () => {
	it("no se renderiza cuando open es false", () => {
		renderModal({ open: false });

		expect(screen.queryByRole("dialog", { name: "Nueva Tarea" })).toBeNull();
		expect(screen.queryByText("Nueva Tarea")).toBeNull();
	});

	it("se renderiza cuando open es true", () => {
		renderModal();

		expect(screen.getByRole("dialog", { name: "Nueva Tarea" })).toBeTruthy();
		expect(screen.getByText("Plataforma de pagos · active")).toBeTruthy();
		expect(screen.getByRole("button", { name: "Crear Tarea" })).toBeTruthy();
		expect(screen.getByRole("button", { name: "Cancelar" })).toBeTruthy();
		expect(titleInput().value).toBe("");
		expect(descriptionInput().value).toBe("");
	});
});

describe("TaskFormModal validation", () => {
	it("desactiva el botón Crear Tarea cuando el título está vacío", () => {
		renderModal();

		expect(
			(screen.getByRole("button", { name: "Crear Tarea" }) as HTMLButtonElement)
				.disabled,
		).toBe(true);
	});

	it("activa el botón Crear Tarea cuando el título tiene contenido", async () => {
		const user = userEvent.setup();
		renderModal();

		await user.type(titleInput(), "Nueva tarea");

		expect(
			(screen.getByRole("button", { name: "Crear Tarea" }) as HTMLButtonElement)
				.disabled,
		).toBe(false);
	});
});

describe("TaskFormModal submission", () => {
	it("llama a onSubmit con los valores del formulario al hacer clic en Crear Tarea", async () => {
		const user = userEvent.setup();
		const { onSubmit } = renderModal();

		// Selecciona un miembro antes de enviar para verificar assignedTo.
		await user.click(screen.getByText("Ana García"));
		await user.type(titleInput(), "Nueva tarea");
		await user.type(descriptionInput(), "Detalles de la tarea");
		await user.click(screen.getByRole("button", { name: "Crear Tarea" }));

		expect(onSubmit).toHaveBeenCalledTimes(1);
		expect(onSubmit).toHaveBeenCalledWith({
			titulo: "Nueva tarea",
			descripcion: "Detalles de la tarea",
			assignedTo: "m1",
		});
	});

	it("no llama a onSubmit con el título vacío", async () => {
		const user = userEvent.setup();
		const { onSubmit } = renderModal();

		await user.click(screen.getByRole("button", { name: "Crear Tarea" }));

		expect(onSubmit).not.toHaveBeenCalled();
	});
});

describe("TaskFormModal closing", () => {
	it("llama a onClose al hacer clic en Cancelar", async () => {
		const user = userEvent.setup();
		const { onClose } = renderModal();

		await user.click(screen.getByRole("button", { name: "Cancelar" }));

		expect(onClose).toHaveBeenCalledTimes(1);
	});

	it("llama a onClose al hacer clic en el botón X", async () => {
		const user = userEvent.setup();
		const { onClose } = renderModal();

		await user.click(closeButton());

		expect(onClose).toHaveBeenCalledTimes(1);
	});
});

describe("TaskFormModal member assignment", () => {
	it("filtra miembros según el search query", async () => {
		const user = userEvent.setup();
		renderModal();

		// Filtra por nombre.
		await user.type(memberSearchInput(), "bruno");
		expect(screen.getByText("Bruno Díaz")).toBeTruthy();
		expect(screen.queryByText("Ana García")).toBeNull();

		// Sin coincidencias muestra el estado vacío.
		await user.type(memberSearchInput(), "xyz");
		expect(screen.getByText("Sin resultados")).toBeTruthy();
	});

	it("filtra miembros por email", async () => {
		const user = userEvent.setup();
		renderModal();

		await user.type(memberSearchInput(), "ana@worklyst");

		expect(screen.getByText("Ana García")).toBeTruthy();
		expect(screen.queryByText("Bruno Díaz")).toBeNull();
	});

	it("selecciona un miembro al hacer clic en un resultado", async () => {
		const user = userEvent.setup();
		renderModal();

		await user.click(screen.getByText("Ana García"));

		// Se muestra la tarjeta de selección y desaparece el buscador.
		expect(screen.getByText("ana@worklyst.dev")).toBeTruthy();
		expect(screen.getByRole("button", { name: "Limpiar selección" })).toBeTruthy();
		expect(
			screen.queryByPlaceholderText("Buscar miembro por nombre o correo..."),
		).toBeNull();
	});

	it("limpia la selección al hacer clic en Limpiar selección", async () => {
		const user = userEvent.setup();
		renderModal();

		await user.click(screen.getByText("Ana García"));
		await user.click(screen.getByRole("button", { name: "Limpiar selección" }));

		// Vuelve a mostrarse el buscador con la lista completa de miembros.
		expect(memberSearchInput().value).toBe("");
		expect(screen.getByText("Ana García")).toBeTruthy();
		expect(screen.getByText("Bruno Díaz")).toBeTruthy();
		expect(
			screen.queryByRole("button", { name: "Limpiar selección" }),
		).toBeNull();
	});
});
