import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ProjectCard } from "#/components/projects/project-card";
import type { Project, ProjectStatus } from "#/lib/projects/types";

function makeProject(overrides: Partial<Project> = {}): Project {
	return {
		id: "p1",
		nombre: "Plataforma de pagos",
		descripcion: "Integración del checkout",
		estado: "active",
		creadorId: "Ada Lovelace",
		creadoEn: "2026-01-01",
		actualizadoEn: "2026-01-02",
		...overrides,
	};
}

function setup(
	overrides: Partial<Project> = {},
) {
	const handlers = {
		onEdit: vi.fn(),
		onFinish: vi.fn(),
		onDelete: vi.fn(),
	};
	const project = makeProject(overrides);
	render(<ProjectCard project={project} index={0} {...handlers} />);
	return { project, ...handlers };
}

afterEach(() => {
	cleanup();
	vi.restoreAllMocks();
});

describe("ProjectCard content", () => {
	it("renders the status, name, description and owner", () => {
		setup();

		expect(screen.getByText("Activo")).toBeTruthy();
		expect(screen.getByText("Plataforma de pagos")).toBeTruthy();
		expect(screen.getByText("Integración del checkout")).toBeTruthy();
		expect(screen.getByTestId("project-owner").textContent).toBe(
			"Ada Lovelace",
		);
		expect(screen.getByText("Creado el 2026-01-01")).toBeTruthy();
	});

	it("omits the description block when the description is null", () => {
		setup({ descripcion: null });

		expect(screen.queryByTestId("project-description")).toBeNull();
	});

	it.each([
		["active", "Activo", "primary"],
		["finished", "Finalizado", "emerald"],
	] as const)(
		"paints the %s status badge with its semantic color",
		(estado: ProjectStatus, label: string, color: string) => {
			setup({ estado });

			expect(screen.getByText(label).className).toContain(color);
		},
	);
});

describe("ProjectCard actions menu", () => {
	it("opens the menu and invokes finish, edit and delete", async () => {
		const user = userEvent.setup();
		const { onEdit, onFinish, onDelete, project } = setup();

		await user.click(
			screen.getByRole("button", { name: "Acciones del proyecto" }),
		);
		await user.click(screen.getByRole("menuitem", { name: "Editar" }));
		expect(onEdit).toHaveBeenCalledWith(project);
		expect(screen.queryByRole("menu")).toBeNull();

		await user.click(
			screen.getByRole("button", { name: "Acciones del proyecto" }),
		);
		await user.click(screen.getByRole("menuitem", { name: "Finalizar" }));
		expect(onFinish).toHaveBeenCalledWith(project);

		await user.click(
			screen.getByRole("button", { name: "Acciones del proyecto" }),
		);
		await user.click(screen.getByRole("menuitem", { name: "Eliminar" }));
		expect(onDelete).toHaveBeenCalledWith(project);
	});

	it("disables the finish action for an already finished project", async () => {
		const user = userEvent.setup();
		const { onFinish } = setup({ estado: "finished" });

		await user.click(
			screen.getByRole("button", { name: "Acciones del proyecto" }),
		);
		const finish = screen.getByRole("menuitem", {
			name: "Finalizar",
		}) as HTMLButtonElement;

		expect(finish.disabled).toBe(true);

		await user.click(finish);
		expect(onFinish).not.toHaveBeenCalled();
	});

	it("closes the menu with Escape", async () => {
		const user = userEvent.setup();
		setup();

		await user.click(
			screen.getByRole("button", { name: "Acciones del proyecto" }),
		);
		expect(screen.getByRole("menu")).toBeTruthy();

		await user.keyboard("{Escape}");

		await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
	});

	it("closes the menu when clicking outside of it", async () => {
		const user = userEvent.setup();
		setup();

		await user.click(
			screen.getByRole("button", { name: "Acciones del proyecto" }),
		);
		expect(screen.getByRole("menu")).toBeTruthy();

		await user.click(document.body);

		await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
	});

	it("does not trigger any action when the card body is clicked", async () => {
		const user = userEvent.setup();
		const handlers = setup();

		await user.click(screen.getByText("Plataforma de pagos"));
		await user.click(screen.getByText("Integración del checkout"));

		expect(handlers.onEdit).not.toHaveBeenCalled();
		expect(handlers.onFinish).not.toHaveBeenCalled();
		expect(handlers.onDelete).not.toHaveBeenCalled();
	});
});
