import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ProjectFormModal } from "#/components/projects/project-form-modal";
import { groupsService } from "#/lib/groups/groups-api";
import { GroupsError, type Group, type GroupDetail } from "#/lib/groups/types";
import type { Project, ProjectFormValues } from "#/lib/projects/types";
import { searchUsers, type User } from "#/lib/user-api";
import { useAuthStore } from "#/stores/auth-store";

vi.mock("#/lib/groups/groups-api", () => ({
	groupsService: {
		list: vi.fn(),
		getDetail: vi.fn(),
	},
}));

vi.mock("#/lib/user-api", () => ({
	searchUsers: vi.fn(),
}));

/** Id del usuario autenticado en estos tests. */
const CURRENT_USER_ID = "user-me";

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

/** Miembros del detalle del Grupo Alfa: incluyen al usuario actual porque el
 * backend siempre lo devuelve; el modal debe excluirlo. */
const alfaMembers: User[] = [
	{ id: CURRENT_USER_ID, nombre: "Yo", email: "yo@worklyst.com" },
	{ id: "u2", nombre: "Juan Pérez", email: "juan@worklyst.com" },
	{ id: "u3", nombre: "María López", email: "maria@worklyst.com" },
];

function makeGroupDetail(members: User[]): GroupDetail {
	return { ...defaultGroups[0], miembros: members };
}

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

/** Usuario de userEvent tipado sin depender de la exportación del paquete. */
type TestUser = ReturnType<typeof userEvent.setup>;

/** Navega al paso 2 con un nombre válido. */
async function goToMembersStep(user: TestUser) {
	await user.type(nameInput(), "Proyecto nuevo");
	await user.click(screen.getByRole("button", { name: "Siguiente" }));
}

/** Abre el desplegable de grupos y elige una opción en el paso 2. */
async function selectGroup(user: TestUser, optionName: string) {
	await user.click(screen.getByRole("combobox"));
	await user.click(screen.getByRole("option", { name: optionName }));
}

afterEach(() => {
	cleanup();
	vi.restoreAllMocks();
	useAuthStore.setState({ token: null, user: null, status: "guest" });
});

beforeEach(() => {
	vi.mocked(groupsService.list).mockResolvedValue(defaultGroups);
	vi.mocked(groupsService.getDetail).mockResolvedValue(
		makeGroupDetail(alfaMembers),
	);
	vi.mocked(searchUsers).mockResolvedValue([]);
	useAuthStore.setState({
		user: {
			id: CURRENT_USER_ID,
			email: "yo@worklyst.com",
			nombre: "Yo",
		},
	});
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

describe("ProjectFormModal member modes", () => {
	it("shows the group dropdown and search when the user has groups", async () => {
		const user = userEvent.setup();
		renderModal();
		await goToMembersStep(user);

		expect(screen.getByRole("combobox")).toBeTruthy();
		expect(screen.getByLabelText("Buscar Personas")).toBeTruthy();
		expect(
			screen.getByText("Selecciona un grupo o busca personas para agregarlas"),
		).toBeTruthy();

		await user.click(screen.getByRole("combobox"));
		expect(screen.getByRole("option", { name: "Grupo Alfa" })).toBeTruthy();
		expect(screen.getByRole("option", { name: "Grupo Beta" })).toBeTruthy();
	});

	it("disables the group dropdown when there are no groups", async () => {
		vi.mocked(groupsService.list).mockResolvedValue([]);
		const user = userEvent.setup();
		renderModal();
		await goToMembersStep(user);

		const combobox = screen.getByRole("combobox") as HTMLButtonElement;
		expect(combobox.disabled).toBe(true);
		expect(screen.getByText("Sin grupo")).toBeTruthy();
		expect(screen.getByLabelText("Buscar Personas")).toBeTruthy();
	});

	it("keeps the modal open when Escape only closes the group dropdown", async () => {
		const user = userEvent.setup();
		const { onClose } = renderModal();
		await goToMembersStep(user);

		await user.click(screen.getByRole("combobox"));
		expect(screen.getByRole("listbox")).toBeTruthy();

		await user.keyboard("{Escape}");

		expect(screen.queryByRole("listbox")).toBeNull();
		expect(onClose).not.toHaveBeenCalled();
		expect(
			screen.getByRole("dialog", { name: "Nuevo proyecto" }),
		).toBeTruthy();
	});

	it("hides the group tools in edit mode", async () => {
		const user = userEvent.setup();
		renderModal({ mode: "edit", project: makeProject() });

		// El listado de grupos solo se pide en creación.
		await waitFor(() => {
			expect(groupsService.list).not.toHaveBeenCalled();
		});

		await user.click(screen.getByRole("button", { name: "Siguiente" }));
		expect(screen.queryByRole("combobox")).toBeNull();
		expect(screen.queryByRole("radio", { name: "Usar Grupo" })).toBeNull();
		expect(screen.getByLabelText("Buscar Personas")).toBeTruthy();
	});

	it("loads the group members when a group is selected and submits them", async () => {
		const user = userEvent.setup();
		const { onSubmit } = renderModal();
		await goToMembersStep(user);

		await selectGroup(user, "Grupo Alfa");

		// El usuario actual queda fuera de la lista de miembros: es el
		// propietario y aparece una sola vez.
		expect(await screen.findByText("Juan Pérez")).toBeTruthy();
		expect(screen.getByText("María López")).toBeTruthy();
		expect(screen.getByText("Tú · Propietario")).toBeTruthy();
		expect(screen.getAllByText("yo@worklyst.com")).toHaveLength(1);

		await user.click(screen.getByRole("button", { name: "Crear proyecto" }));

		expect(groupsService.getDetail).toHaveBeenCalledWith("g1");
		expect(onSubmit).toHaveBeenCalledWith({
			nombre: "Proyecto nuevo",
			descripcion: "",
			grupoId: "g1",
			memberIds: ["u2", "u3"],
		});
	});

	it("removes an individual group member before submitting", async () => {
		const user = userEvent.setup();
		const { onSubmit } = renderModal();
		await goToMembersStep(user);

		await selectGroup(user, "Grupo Alfa");
		await screen.findByText("Juan Pérez");

		const removeButtons = screen.getAllByRole("button", { name: "Quitar" });
		await user.click(removeButtons[0]);

		expect(screen.queryByText("Juan Pérez")).toBeNull();
		expect(screen.getByText("María López")).toBeTruthy();

		await user.click(screen.getByRole("button", { name: "Crear proyecto" }));
		expect(onSubmit).toHaveBeenCalledWith({
			nombre: "Proyecto nuevo",
			descripcion: "",
			grupoId: "g1",
			memberIds: ["u3"],
		});
	});

	it("combines group members with manual search without switching modes", async () => {
		vi.mocked(searchUsers).mockResolvedValue([
			{ id: "u4", nombre: "Sofía Ramírez", email: "sofia@worklyst.com" },
		]);
		const user = userEvent.setup();
		const { onSubmit } = renderModal();
		await goToMembersStep(user);

		await selectGroup(user, "Grupo Alfa");
		expect(await screen.findByText("Juan Pérez")).toBeTruthy();

		// Search is available right away — no mode switch needed.
		expect(screen.getByLabelText("Buscar Personas")).toBeTruthy();

		await user.type(screen.getByLabelText("Buscar Personas"), "Sofía");
		await waitFor(() => {
			expect(
				screen.getByRole("button", { name: /Sofía Ramírez/ }),
			).toBeTruthy();
		});
		await user.click(screen.getByRole("button", { name: /Sofía Ramírez/ }));

		expect(screen.getByText("Sofía Ramírez")).toBeTruthy();
		await user.click(screen.getByRole("button", { name: "Crear proyecto" }));

		expect(onSubmit).toHaveBeenCalledWith({
			nombre: "Proyecto nuevo",
			descripcion: "",
			grupoId: "g1",
			memberIds: ["u2", "u3", "u4"],
		});
	});

	it("shows an error with retry when the group members fail to load", async () => {
		vi.mocked(groupsService.getDetail)
			.mockRejectedValueOnce(
				new GroupsError(
					"network",
					"No pudimos conectar con el servidor. Revisa tu conexión e inténtalo de nuevo.",
					0,
				),
			)
			.mockResolvedValueOnce(makeGroupDetail(alfaMembers));
		const user = userEvent.setup();
		const { onSubmit } = renderModal();
		await goToMembersStep(user);

		await selectGroup(user, "Grupo Alfa");

		expect(
			await screen.findByText(
				"No pudimos conectar con el servidor. Revisa tu conexión e inténtalo de nuevo.",
			),
		).toBeTruthy();
		expect(
			screen.getByRole("button", { name: "Reintentar" }),
		).toBeTruthy();

		await user.click(screen.getByRole("button", { name: "Reintentar" }));
		expect(await screen.findByText("Juan Pérez")).toBeTruthy();

		await user.click(screen.getByRole("button", { name: "Crear proyecto" }));
		expect(onSubmit).toHaveBeenCalledWith({
			nombre: "Proyecto nuevo",
			descripcion: "",
			grupoId: "g1",
			memberIds: ["u2", "u3"],
		});
	});
});
