import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ProjectFormModal } from "#/components/projects/project-form-modal";
import { groupsService } from "#/lib/groups/groups-api";
import type { Group } from "#/lib/groups/types";
import type { Project, ProjectFormValues } from "#/lib/projects/types";

vi.mock("#/lib/groups/groups-api", () => ({
	groupsService: {
		list: vi.fn(),
	},
}));

function makeProject(overrides: Partial<Project> = {}): Project {
	return {
		id: "p1",
		nombre: "Plataforma de pagos",
		descripcion: "Integración del checkout",
		estado: "active",
		creadorId: "user-123",
		creadorNombre: "Ada Lovelace",
		creadoEn: "2026-01-01",
		actualizadoEn: "2026-01-02",
		...overrides,
	};
}

function makeGroup(overrides: Partial<Group> = {}): Group {
	return {
		id: "g1",
		nombre: "Grupo Alfa",
		descripcion: null,
		creador: "Ada Lovelace",
		creadoEn: "2026-01-01",
		totalMiembros: 2,
		totalProyectos: 0,
		...overrides,
	};
}

const defaultGroups: Group[] = [
	makeGroup(),
	makeGroup({ id: "g2", nombre: "Grupo Beta" }),
];

interface ModalProps {
	open?: boolean;
	mode?: "create" | "edit";
	project?: Project | null;
	pending?: boolean;
	error?: string | null;
	onSubmit?: (values: ProjectFormValues) => void;
	onClose?: () => void;
}

function renderModal(props: ModalProps = {}) {
	const onSubmit = props.onSubmit ?? vi.fn();
	const onClose = props.onClose ?? vi.fn();
	render(
		<ProjectFormModal
			open={props.open ?? true}
			mode={props.mode ?? "create"}
			project={props.project ?? null}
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

afterEach(() => {
	cleanup();
	vi.restoreAllMocks();
});

beforeEach(() => {
	vi.mocked(groupsService.list).mockResolvedValue(defaultGroups);
});

describe("ProjectFormModal modes", () => {
	it("renders the create mode with an empty form", () => {
		renderModal();

		expect(screen.getByRole("dialog", { name: "Nuevo proyecto" })).toBeTruthy();
		expect(screen.getByRole("button", { name: "Siguiente" })).toBeTruthy();
		expect(nameInput().value).toBe("");
		expect(descriptionInput().value).toBe("");
	});

	it("renders the edit mode prefilled with the project values", async () => {
		const user = userEvent.setup();
		renderModal({ mode: "edit", project: makeProject() });

		expect(
			screen.getByRole("dialog", { name: "Editar proyecto" }),
		).toBeTruthy();
		expect(screen.getByRole("button", { name: "Siguiente" })).toBeTruthy();
		expect(nameInput().value).toBe("Plataforma de pagos");
		expect(descriptionInput().value).toBe("Integración del checkout");

		await user.click(screen.getByRole("button", { name: "Siguiente" }));
		expect(screen.getByRole("button", { name: "Guardar cambios" })).toBeTruthy();
	});
});

describe("ProjectFormModal validation", () => {
	it("disables the submit while the name is empty", () => {
		renderModal();

		expect(
			(screen.getByRole("button", { name: "Siguiente" }) as HTMLButtonElement)
				.disabled,
		).toBe(true);
	});

	it("shows the required error and keeps the submit disabled with only spaces", async () => {
		const user = userEvent.setup();
		renderModal();

		await user.type(nameInput(), "   ");

		expect(screen.getByText("El nombre es obligatorio")).toBeTruthy();
		expect(
			(screen.getByRole("button", { name: "Siguiente" }) as HTMLButtonElement)
				.disabled,
		).toBe(true);
	});

	it("enables the submit once the name has content", async () => {
		const user = userEvent.setup();
		renderModal();

		await user.type(nameInput(), "Nuevo proyecto");

		expect(screen.queryByText("El nombre es obligatorio")).toBeNull();
		expect(
			(screen.getByRole("button", { name: "Siguiente" }) as HTMLButtonElement)
				.disabled,
		).toBe(false);
	});
});

describe("ProjectFormModal submission", () => {
	it("submits the typed name and description", async () => {
		const user = userEvent.setup();
		const { onSubmit } = renderModal();

		await user.type(nameInput(), "Nuevo proyecto");
		await user.type(descriptionInput(), "Detalles del proyecto");
		await user.click(screen.getByRole("button", { name: "Siguiente" }));
		await user.click(screen.getByRole("button", { name: "Crear proyecto" }));

		expect(onSubmit).toHaveBeenCalledWith({
			nombre: "Nuevo proyecto",
			descripcion: "Detalles del proyecto",
			memberIds: [],
		});
	});

	it("does not submit an empty form", async () => {
		const user = userEvent.setup();
		const { onSubmit } = renderModal();

		await user.click(screen.getByRole("button", { name: "Siguiente" }));

		expect(onSubmit).not.toHaveBeenCalled();
	});
});

describe("ProjectFormModal closing", () => {
	it("closes with Escape", async () => {
		const user = userEvent.setup();
		const { onClose } = renderModal();

		await user.keyboard("{Escape}");

		expect(onClose).toHaveBeenCalledTimes(1);
	});

	it("closes with the Cancel button", async () => {
		const user = userEvent.setup();
		const { onClose } = renderModal();

		await user.click(screen.getByRole("button", { name: "Cancelar" }));

		expect(onClose).toHaveBeenCalledTimes(1);
	});

	it("closes with the overlay", async () => {
		const user = userEvent.setup();
		const { onClose } = renderModal();

		await user.click(screen.getByTestId("modal-overlay"));

		expect(onClose).toHaveBeenCalledTimes(1);
	});
});

describe("ProjectFormModal accessibility", () => {
	it("moves the focus inside the dialog on open", async () => {
		renderModal();

		const firstFocusable = screen.getByRole("button", { name: "Cerrar" });
		await waitFor(() => expect(document.activeElement).toBe(firstFocusable));
	});

	it("traps Tab and Shift+Tab inside the modal", async () => {
		const user = userEvent.setup();
		renderModal();

		await user.type(nameInput(), "Proyecto");
		const first = screen.getByRole("button", { name: "Cerrar" });
		const last = screen.getByRole("button", { name: "Siguiente" });
		first.focus();
		await waitFor(() => expect(document.activeElement).toBe(first));

		await user.keyboard("{Shift>}{Tab}{/Shift}");
		expect(document.activeElement).toBe(last);

		await user.keyboard("{Tab}");
		expect(document.activeElement).toBe(first);
	});

	it("returns the focus to the trigger when it closes", async () => {
		const user = userEvent.setup();

		function Harness() {
			const [open, setOpen] = useState(false);
			return (
				<>
					<button type="button" onClick={() => setOpen(true)}>
						Abrir modal
					</button>
					<ProjectFormModal
						open={open}
						mode="create"
						pending={false}
						error={null}
						onSubmit={() => {}}
						onClose={() => setOpen(false)}
					/>
				</>
			);
		}

		render(<Harness />);
		const trigger = screen.getByRole("button", { name: "Abrir modal" });

		await user.click(trigger);
		await screen.findByRole("dialog", { name: "Nuevo proyecto" });
		await user.keyboard("{Escape}");

		await waitFor(() =>
			expect(screen.queryByRole("dialog", { name: "Nuevo proyecto" })).toBeNull(),
		);
		expect(document.activeElement).toBe(trigger);
	});
});

describe("ProjectFormModal service error and loading", () => {
	it("keeps the written values and shows the service error", async () => {
		const user = userEvent.setup();

		function Harness() {
			const [error, setError] = useState<string | null>(null);
			return (
				<ProjectFormModal
					open
					mode="create"
					pending={false}
					error={error}
					onSubmit={() => setError("No se pudo guardar el proyecto")}
					onClose={() => {}}
				/>
			);
		}

		render(<Harness />);
		await user.type(nameInput(), "Mi proyecto");
		await user.type(descriptionInput(), "Detalles");
		await user.click(screen.getByRole("button", { name: "Siguiente" }));
		await user.click(screen.getByRole("button", { name: "Crear proyecto" }));

		expect(screen.getByRole("alert").textContent).toContain(
			"No se pudo guardar el proyecto",
		);
		await user.click(screen.getByRole("button", { name: "Atrás" }));
		expect(nameInput().value).toBe("Mi proyecto");
		expect(descriptionInput().value).toBe("Detalles");
	});

	it("disables the submit and avoids double submission while pending", async () => {
		const user = userEvent.setup();
		const onSubmit = vi.fn();

		function Harness() {
			const [pending, setPending] = useState(false);
			return (
				<ProjectFormModal
					open
					mode="create"
					pending={pending}
					error={null}
					onSubmit={(values) => {
						onSubmit(values);
						setPending(true);
					}}
					onClose={() => {}}
				/>
			);
		}

		render(<Harness />);
		await user.type(nameInput(), "Proyecto");
		await user.click(screen.getByRole("button", { name: "Siguiente" }));
		await user.click(screen.getByRole("button", { name: "Crear proyecto" }));

		expect(onSubmit).toHaveBeenCalledTimes(1);
		const submit = screen.getByRole("button", {
			name: "Guardando...",
		}) as HTMLButtonElement;
		expect(submit.disabled).toBe(true);

		await user.click(submit);
		expect(onSubmit).toHaveBeenCalledTimes(1);
	});
});

describe("ProjectFormModal group selector", () => {
	it("shows the group selector with the user groups in create mode", async () => {
		renderModal();

		const select = (await screen.findByTestId(
			"project-group-select",
		)) as HTMLSelectElement;
		const options = Array.from(select.options).map(
			(option) => option.textContent,
		);
		expect(options).toEqual(["Sin grupo", "Grupo Alfa", "Grupo Beta"]);
	});

	it("hides the group selector in edit mode", async () => {
		renderModal({ mode: "edit", project: makeProject() });

		// El listado de grupos solo se pide en creación.
		await waitFor(() => {
			expect(groupsService.list).not.toHaveBeenCalled();
		});
		expect(screen.queryByTestId("project-group-select")).toBeNull();
	});

	it("submits the selected group id", async () => {
		const user = userEvent.setup();
		const { onSubmit } = renderModal();

		const select = await screen.findByTestId("project-group-select");
		await user.selectOptions(select, "g2");
		await user.type(nameInput(), "Proyecto agrupado");
		await user.click(screen.getByRole("button", { name: "Siguiente" }));
		await user.click(screen.getByRole("button", { name: "Crear proyecto" }));

		expect(onSubmit).toHaveBeenCalledWith({
			nombre: "Proyecto agrupado",
			descripcion: "",
			grupoId: "g2",
			memberIds: [],
		});
	});
});
