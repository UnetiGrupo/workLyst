import {
	cleanup,
	render,
	screen,
	waitFor,
	within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { GroupFormModal } from "#/components/groups/group-form-modal";
import type { GroupFormValues } from "#/lib/groups/types";
import { searchUsers, type User } from "#/lib/user-api";

// El modal consume `searchUsers`; se doble el módulo completo (sin red).
vi.mock("#/lib/user-api", () => ({
	searchUsers: vi.fn(),
}));

function makeUser(overrides: Partial<User> = {}): User {
	return {
		id: "u2",
		nombre: "Ada Lovelace",
		email: "ada@worklyst.com",
		...overrides,
	};
}

interface ModalProps {
	open?: boolean;
	pending?: boolean;
	error?: string | null;
	onSubmit?: (values: GroupFormValues, memberIds: string[]) => void;
	onClose?: () => void;
}

function renderModal(props: ModalProps = {}) {
	const onSubmit = props.onSubmit ?? vi.fn();
	const onClose = props.onClose ?? vi.fn();
	render(
		<GroupFormModal
			open={props.open ?? true}
			pending={props.pending ?? false}
			error={props.error ?? null}
			onSubmit={onSubmit}
			onClose={onClose}
		/>,
	);
	return { onSubmit, onClose };
}

function nameInput() {
	return screen.getByLabelText("Nombre") as HTMLInputElement;
}

function descriptionInput() {
	return screen.getByLabelText("Descripción") as HTMLTextAreaElement;
}

function searchInput() {
	return screen.getByLabelText("Buscar Personas") as HTMLInputElement;
}

function submitButton() {
	return screen.getByRole("button", { name: "Crear grupo" }) as HTMLButtonElement;
}

afterEach(() => {
	cleanup();
	vi.restoreAllMocks();
});

describe("GroupFormModal validation", () => {
	it("disables the submit until the name is filled", async () => {
		const user = userEvent.setup();
		renderModal();

		expect(submitButton().disabled).toBe(true);

		// Solo espacios: sigue deshabilitado.
		await user.type(nameInput(), "   ");
		expect(submitButton().disabled).toBe(true);

		await user.type(nameInput(), "Grupo de diseño");
		expect(submitButton().disabled).toBe(false);
	});

	it("disables the submit while pending", () => {
		renderModal({ pending: true, error: null });

		const saving = screen.getByRole("button", {
			name: "Guardando...",
		}) as HTMLButtonElement;
		expect(saving.disabled).toBe(true);
	});
});

describe("GroupFormModal submission", () => {
	it("submits the trimmed name and description", async () => {
		const user = userEvent.setup();
		const { onSubmit } = renderModal();

		await user.type(nameInput(), "  Grupo nuevo  ");
		await user.type(descriptionInput(), "  Detalles del grupo  ");
		await user.click(submitButton());

		expect(onSubmit).toHaveBeenCalledWith(
			{ nombre: "Grupo nuevo", descripcion: "Detalles del grupo" },
			[],
		);
	});

	it("submits the selected member ids", async () => {
		vi.mocked(searchUsers).mockResolvedValue([
			makeUser(),
			makeUser({ id: "u3", nombre: "Linus Torvalds", email: "linus@worklyst.com" }),
		]);
		const user = userEvent.setup();
		const { onSubmit } = renderModal();

		await user.type(nameInput(), "Grupo nuevo");
		await user.type(searchInput(), "ada");
		// El debounce de búsqueda tarda 300 ms.
		await waitFor(
			() => expect(screen.getByText("Ada Lovelace")).toBeTruthy(),
			{ timeout: 2000 },
		);
		await user.click(screen.getByRole("button", { name: /Ada Lovelace/ }));
		await user.click(submitButton());

		expect(onSubmit).toHaveBeenCalledWith(
			{ nombre: "Grupo nuevo", descripcion: "" },
			["u2"],
		);
	});

	it("does not submit an empty form", async () => {
		const user = userEvent.setup();
		const { onSubmit } = renderModal();

		await user.click(submitButton());

		expect(onSubmit).not.toHaveBeenCalled();
	});
});

describe("GroupFormModal members", () => {
	it("searches users, adds and removes members", async () => {
		vi.mocked(searchUsers).mockResolvedValue([
			makeUser(),
			makeUser({ id: "u3", nombre: "Linus Torvalds", email: "linus@worklyst.com" }),
		]);
		const user = userEvent.setup();
		renderModal();

		await user.type(searchInput(), "a");
		await waitFor(
			() => expect(screen.getByText("Ada Lovelace")).toBeTruthy(),
			{ timeout: 2000 },
		);

		await user.click(screen.getByRole("button", { name: /Ada Lovelace/ }));

		// Añadida: el mensaje de vacío desaparece y aparece el botón "Quitar".
		expect(
			screen.queryByText("Aún no has agregado miembros"),
		).toBeNull();
		expect(screen.getByRole("button", { name: "Quitar" })).toBeTruthy();

		await user.click(screen.getByRole("button", { name: "Quitar" }));
		expect(
			await screen.findByText("Aún no has agregado miembros"),
		).toBeTruthy();
	});

	it("hides already selected users from the results", async () => {
		vi.mocked(searchUsers).mockResolvedValue([
			makeUser(),
			makeUser({ id: "u3", nombre: "Linus Torvalds", email: "linus@worklyst.com" }),
		]);
		const user = userEvent.setup();
		renderModal();

		await user.type(searchInput(), "a");
		await waitFor(
			() => expect(screen.getByText("Linus Torvalds")).toBeTruthy(),
			{ timeout: 2000 },
		);
		await user.click(screen.getByRole("button", { name: /Ada Lovelace/ }));

		// Nueva búsqueda: cada resultado es un hijo directo del contenedor;
		// Ada ya no debe aparecer en la lista de resultados.
		await user.type(searchInput(), "a");
		const linusButton = await screen.findByRole(
			"button",
			{ name: /Linus Torvalds/ },
			{ timeout: 2000 },
		);
		const resultsContainer = linusButton.parentElement as HTMLElement;
		expect(
			within(resultsContainer).queryByText("Ada Lovelace"),
		).toBeNull();
	});
});

describe("GroupFormModal closing", () => {
	it("closes with the Cancel button and with Escape", async () => {
		const user = userEvent.setup();
		const { onClose } = renderModal();

		await user.click(screen.getByRole("button", { name: "Cancelar" }));
		expect(onClose).toHaveBeenCalledTimes(1);

		await user.keyboard("{Escape}");
		expect(onClose).toHaveBeenCalledTimes(2);
	});

	it("shows the service error with role alert", () => {
		renderModal({ error: "No se pudo crear el grupo" });

		expect(screen.getByRole("alert").textContent).toBe(
			"No se pudo crear el grupo",
		);
	});
});
