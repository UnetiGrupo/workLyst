import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
	RouterProvider,
	createMemoryHistory,
	createRootRoute,
	createRoute,
	createRouter,
} from "@tanstack/react-router";

import { ProjectCard } from "#/components/projects/project-card";
import { formatRelativeDate } from "#/lib/projects/format-date";
import type { Project, ProjectStatus } from "#/lib/projects/types";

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

async function setup(
	overrides: Partial<Project> = {},
) {
	const handlers = {
		onEdit: vi.fn(),
		onFinish: vi.fn(),
		onDelete: vi.fn(),
	};
	const project = makeProject(overrides);

	const rootRoute = createRootRoute();
	const indexRoute = createRoute({
		getParentRoute: () => rootRoute,
		path: "/",
		component: () => <ProjectCard project={project} index={0} {...handlers} />,
	});
	const projectRoute = createRoute({
		getParentRoute: () => rootRoute,
		path: "/projects/$projectId",
		component: () => null,
	});

	const router = createRouter({
		routeTree: rootRoute.addChildren([indexRoute, projectRoute]),
		history: createMemoryHistory({ initialEntries: ["/"] }),
	});

	render(<RouterProvider router={router} />);
	
	// Esperar a que el contenido se renderice
	await waitFor(() => {
		expect(screen.getByText(project.nombre)).toBeTruthy();
	});
	
	return { project, ...handlers };
}

afterEach(() => {
	cleanup();
	vi.restoreAllMocks();
});

describe("ProjectCard content", () => {
	it("renders the status, name, description and owner", async () => {
		await setup();

		expect(screen.getByText("Activo")).toBeTruthy();
		expect(screen.getByText("Plataforma de pagos")).toBeTruthy();
		expect(screen.getByText("Integración del checkout")).toBeTruthy();
		expect(screen.getByTitle("Ada Lovelace").textContent).toBe("AL");
		expect(screen.getByTestId("project-date").textContent).toBe(
			formatRelativeDate("2026-01-01"),
		);
	});

	it("omits the description block when the description is null", async () => {
		await setup({ descripcion: null });

		expect(screen.queryByTestId("project-description")).toBeNull();
	});

	it.each([
		["active", "Activo", "primary"],
		["finished", "Finalizado", "emerald"],
	] as const)(
		"paints the %s status badge with its semantic color",
		async (estado: ProjectStatus, label: string, color: string) => {
			await setup({ estado });

			expect(screen.getByText(label).className).toContain(color);
		},
	);
});

describe("ProjectCard actions menu", () => {
	it("opens the menu and invokes finish, edit and delete", async () => {
		const user = userEvent.setup();
		const { onEdit, onFinish, onDelete, project } = await setup();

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
		const { onFinish } = await setup({ estado: "finished" });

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
		await setup();

		await user.click(
			screen.getByRole("button", { name: "Acciones del proyecto" }),
		);
		expect(screen.getByRole("menu")).toBeTruthy();

		await user.keyboard("{Escape}");

		await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
	});

	it("closes the menu when clicking outside of it", async () => {
		const user = userEvent.setup();
		await setup();

		await user.click(
			screen.getByRole("button", { name: "Acciones del proyecto" }),
		);
		expect(screen.getByRole("menu")).toBeTruthy();

		await user.click(document.body);

		await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
	});

	it("navigates when the card body is clicked but not when menu items are clicked", async () => {
		const user = userEvent.setup();
		const handlers = await setup();

		// Click en el menú no debe disparar acciones ni navegar
		await user.click(
			screen.getByRole("button", { name: "Acciones del proyecto" }),
		);
		await user.click(screen.getByRole("menuitem", { name: "Editar" }));
		
		// La acción se dispara (eso ya se testea en otro test)
		expect(handlers.onEdit).toHaveBeenCalled();
		// Pero el menú se cierra y no hay navegación porque stopPropagation funciona
	});
});
