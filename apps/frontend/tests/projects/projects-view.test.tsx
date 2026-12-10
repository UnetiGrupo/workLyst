import {
	Outlet,
	RouterProvider,
	createMemoryHistory,
	createRootRoute,
	createRoute,
	createRouter,
} from "@tanstack/react-router";
import {
	cleanup,
	render,
	screen,
	waitFor,
	within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { Header, HeaderActionsProvider } from "#/components/layout/header";
import { projectsService } from "#/lib/projects/projects-api";
import { type Project, ProjectsError } from "#/lib/projects/types";
import { ProjectsView } from "#/routes/projects";
import { useAuthStore } from "#/stores/auth-store";

// Integración de la vista: el servicio singleton se doble con `vi.spyOn`
// sobre un seed en memoria (sin red y sin dependencia del entorno).

/** Retardo artificial del listado para poder afirmar sobre el skeleton. */
const LIST_LATENCY_MS = 100;

function seedRecords(): Project[] {
	return [
		{
			id: "p1",
			nombre: "Rediseño del portal web",
			descripcion: "Renovación de la interfaz pública y del área de clientes.",
			estado: "active",
			creadorId: "user-1",
			creadorNombre: "Ana Torres",
			creadoEn: "2026-05-26",
			actualizadoEn: "2026-06-13",
		},
		{
			id: "p2",
			nombre: "App móvil Worklyst",
			descripcion: "Primera versión móvil para iOS y Android.",
			estado: "active",
			creadorId: "user-2",
			creadorNombre: "Ada Lovelace",
			creadoEn: "2026-06-12",
			actualizadoEn: "2026-06-12",
		},
		{
			id: "p3",
			nombre: "Migración de base de datos",
			descripcion: "Traslado del esquema heredado al nuevo motor.",
			estado: "active",
			creadorId: "user-3",
			creadorNombre: "Sofía Ramírez",
			creadoEn: "2026-05-01",
			actualizadoEn: "2026-06-05",
		},
		{
			id: "p4",
			nombre: "Plataforma de cursos",
			descripcion: "Módulo de formación con progreso por estudiante.",
			estado: "active",
			creadorId: "user-4",
			creadorNombre: "Marta Gómez",
			creadoEn: "2026-05-16",
			actualizadoEn: "2026-06-10",
		},
		{
			id: "p5",
			nombre: "Sitio de documentación",
			descripcion: "Guías y referencia pública del producto.",
			estado: "finished",
			creadorId: "user-5",
			creadorNombre: "Pablo Ruiz",
			creadoEn: "2026-03-27",
			actualizadoEn: "2026-06-03",
		},
		{
			id: "p6",
			nombre: "Dashboard de analítica",
			descripcion: "Panel interno con métricas de uso.",
			estado: "finished",
			creadorId: "user-6",
			creadorNombre: "Raúl Moreno",
			creadoEn: "2026-02-16",
			actualizadoEn: "2026-05-06",
		},
	];
}

let records: Project[];

function requireRecord(id: string): Project {
	const project = records.find((record) => record.id === id);
	if (!project) {
		throw new ProjectsError("not_found", "Proyecto no encontrado", 404);
	}
	return project;
}

function delay(ms: number): Promise<void> {
	return new Promise((resolve) => setTimeout(resolve, ms));
}

function SigninMarker() {
	return <div>Iniciar sesión</div>;
}

function renderProjectsView() {
	const rootRoute = createRootRoute({
		component: () => (
			<HeaderActionsProvider>
				<Header />
				<Outlet />
			</HeaderActionsProvider>
		),
	});
	const projectsRoute = createRoute({
		getParentRoute: () => rootRoute,
		path: "/projects",
		component: ProjectsView,
	});
	const signinRoute = createRoute({
		getParentRoute: () => rootRoute,
		path: "/auth/signin",
		component: SigninMarker,
	});
	const routeTree = rootRoute.addChildren([projectsRoute, signinRoute]);
	const router = createRouter({
		routeTree,
		history: createMemoryHistory({ initialEntries: ["/projects"] }),
	});

	render(<RouterProvider router={router} />);
	return router;
}

async function waitForGrid() {
	await screen.findByText("Rediseño del portal web");
}

function cardFor(name: string): HTMLElement {
	const node = screen.getByText(name).closest("article");
	if (!node) {
		throw new Error(`Tarjeta no encontrada: ${name}`);
	}
	return node as HTMLElement;
}

function gridContainer(): HTMLElement {
	return screen.getByTestId("projects-grid");
}

beforeEach(() => {
	// Seed en memoria por test: cada método del servicio opera sobre `records`.
	globalThis.localStorage?.clear();
	records = seedRecords();

	vi.spyOn(projectsService, "list").mockImplementation(async () => {
		await delay(LIST_LATENCY_MS);
		return records.map((record) => ({ ...record }));
	});
	vi.spyOn(projectsService, "create").mockImplementation(async (input) => {
		const created: Project = {
			id: `n${records.length + 1}`,
			nombre: input.nombre,
			descripcion: input.descripcion.length > 0 ? input.descripcion : null,
			estado: "active",
			creadorId: "user-ada",
			creadorNombre: "Ada Lovelace",
			creadoEn: "2026-06-15",
			actualizadoEn: "2026-06-15",
		};
		records.push(created);
		return created;
	});
	vi.spyOn(projectsService, "update").mockImplementation(async (id, values) => {
		const target = requireRecord(id);
		target.nombre = values.nombre;
		target.descripcion =
			values.descripcion.length > 0 ? values.descripcion : null;
	});
	vi.spyOn(projectsService, "finish").mockImplementation(async (id) => {
		requireRecord(id).estado = "finished";
	});
	vi.spyOn(projectsService, "remove").mockImplementation(async (id) => {
		requireRecord(id);
		records = records.filter((record) => record.id !== id);
	});

	useAuthStore.setState({
		token: "session-token",
		user: { id: "u1", email: "ada@worklyst.com", nombre: "Ada Lovelace" },
		status: "authenticated",
	});
});

afterEach(() => {
	cleanup();
	vi.restoreAllMocks();
});

describe("ProjectsView guard", () => {
	it("redirects a guest to the sign-in page", async () => {
		useAuthStore.setState({ token: null, user: null, status: "guest" });
		renderProjectsView();

		expect(await screen.findByText("Iniciar sesión")).toBeTruthy();
		expect(screen.queryByRole("heading", { name: "Proyectos" })).toBeNull();
	});
});

describe("ProjectsView loading", () => {
	it("shows skeletons without cards or empty states until the list is ready", async () => {
		renderProjectsView();

		expect(await screen.findByLabelText("Cargando proyectos")).toBeTruthy();
		expect(screen.queryByText("Aún no hay proyectos")).toBeNull();
		expect(screen.queryByText("No se encontraron proyectos")).toBeNull();
		expect(screen.queryByText("Rediseño del portal web")).toBeNull();

		await waitForGrid();

		expect(screen.queryByLabelText("Cargando proyectos")).toBeNull();
		expect(screen.getAllByRole("article")).toHaveLength(6);
	});
});

describe("ProjectsView header slot", () => {
	it("registers the search bar and the primary action in the header", async () => {
		renderProjectsView();
		await waitForGrid();

		expect(screen.getByPlaceholderText("Buscar proyectos...")).toBeTruthy();
		expect(screen.getByRole("button", { name: "Nuevo proyecto" })).toBeTruthy();
	});
});

describe("ProjectsView search and filters", () => {
	it("filters the grid live by name as the member types", async () => {
		const user = userEvent.setup();
		renderProjectsView();
		await waitForGrid();

		await user.type(screen.getByPlaceholderText("Buscar proyectos..."), "móvil");

		expect(screen.getByText("App móvil Worklyst")).toBeTruthy();
		expect(screen.queryByText("Rediseño del portal web")).toBeNull();
		expect(screen.getAllByRole("article")).toHaveLength(1);
	});

	it("applies the status filter pills live and shows the counts", async () => {
		const user = userEvent.setup();
		renderProjectsView();
		await waitForGrid();

		expect(
			screen.getByRole("button", { name: /^Todos/ }).textContent,
		).toContain("6");

		await user.click(screen.getByRole("button", { name: /^Completados/ }));
		expect(
			screen.getByRole("button", { name: /^Completados/ }).textContent,
		).toContain("2");
		expect(screen.getAllByRole("article")).toHaveLength(2);

		await user.click(screen.getByRole("button", { name: /^Activos/ }));
		expect(
			screen.getByRole("button", { name: /^Activos/ }).textContent,
		).toContain("4");
		expect(screen.getAllByRole("article")).toHaveLength(4);
	});

	it("combines search and status and clears them all", async () => {
		const user = userEvent.setup();
		renderProjectsView();
		await waitForGrid();

		await user.click(screen.getByRole("button", { name: /^Completados/ }));
		await user.type(
			screen.getByPlaceholderText("Buscar proyectos..."),
			"Dashboard",
		);

		expect(screen.getAllByRole("article")).toHaveLength(1);
		expect(screen.getByText("Dashboard de analítica")).toBeTruthy();

		await user.type(screen.getByPlaceholderText("Buscar proyectos..."), "zzz");
		await user.click(
			within(screen.getByTestId("empty-results")).getByRole("button", {
				name: "Limpiar filtros",
			}),
		);

		expect(screen.getAllByRole("article")).toHaveLength(6);
	});

	it("renders both Cuadrícula and Lista view tabs on first render and persists selection", async () => {
		const user = userEvent.setup();
		renderProjectsView();
		await waitForGrid();

		const gridTab = screen.getByRole("tab", { name: "Cuadrícula" });
		const listTab = screen.getByRole("tab", { name: "Lista" });
		expect(gridTab).toBeTruthy();
		expect(listTab).toBeTruthy();
		expect(gridTab.getAttribute("aria-selected")).toBe("true");
		expect(listTab.getAttribute("aria-selected")).toBe("false");

		await user.click(listTab);
		expect(listTab.getAttribute("aria-selected")).toBe("true");
		expect(gridTab.getAttribute("aria-selected")).toBe("false");
		expect(globalThis.localStorage.getItem("worklyst.projects.viewMode")).toBe(
			"list",
		);

		cleanup();
		renderProjectsView();
		await waitForGrid();
		expect(
			screen.getByRole("tab", { name: "Lista" }).getAttribute("aria-selected"),
		).toBe("true");
	});
});

describe("ProjectsView empty states", () => {
	it("shows the no-results state and clears the filters", async () => {
		const user = userEvent.setup();
		renderProjectsView();
		await waitForGrid();

		await user.type(
			screen.getByPlaceholderText("Buscar proyectos..."),
			"zzzz",
		);

		expect(screen.getByText("No se encontraron proyectos")).toBeTruthy();
		expect(screen.queryAllByRole("article")).toHaveLength(0);

		await user.click(
			within(screen.getByTestId("empty-results")).getByRole("button", {
				name: "Limpiar filtros",
			}),
		);

		expect(screen.queryByText("No se encontraron proyectos")).toBeNull();
		expect(screen.getAllByRole("article")).toHaveLength(6);
	});

	it("shows the empty-workspace state and opens the creation modal", async () => {
		const seeded = await projectsService.list();
		await Promise.all(
			seeded.map((project) => projectsService.remove(project.id)),
		);

		const user = userEvent.setup();
		renderProjectsView();

		expect(await screen.findByText("Aún no hay proyectos")).toBeTruthy();
		expect(screen.queryAllByRole("article")).toHaveLength(0);

		await user.click(
			within(screen.getByTestId("empty-workspace")).getByRole("button", {
				name: "Nuevo proyecto",
			}),
		);

		expect(screen.getByRole("dialog", { name: "Nuevo proyecto" })).toBeTruthy();
	});
});

describe("ProjectsView mutations", () => {
	it("creates a project and shows it in the grid", async () => {
		const user = userEvent.setup();
		renderProjectsView();
		await waitForGrid();

		await user.click(screen.getByRole("button", { name: "Nuevo proyecto" }));
		const dialog = screen.getByRole("dialog", { name: "Nuevo proyecto" });
		await user.type(within(dialog).getByLabelText("Nombre"), "Proyecto nuevo");
		await user.click(
			within(dialog).getByRole("button", { name: "Siguiente" }),
		);
		await user.click(
			within(dialog).getByRole("button", { name: "Crear proyecto" }),
		);

		expect(await screen.findByText("Proyecto nuevo")).toBeTruthy();
		expect(screen.queryByRole("dialog", { name: "Nuevo proyecto" })).toBeNull();
	});

	it("edits a project and reflects the new name", async () => {
		const user = userEvent.setup();
		renderProjectsView();
		await waitForGrid();

		const card = cardFor("Rediseño del portal web");
		await user.click(
			within(card).getByRole("button", { name: "Acciones del proyecto" }),
		);
		await user.click(screen.getByRole("menuitem", { name: "Editar" }));

		const dialog = screen.getByRole("dialog", { name: "Editar proyecto" });
		const name = within(dialog).getByLabelText("Nombre");
		await user.clear(name);
		await user.type(name, "Portal renovado");
		await user.click(
			within(dialog).getByRole("button", { name: "Siguiente" }),
		);
		await user.click(
			within(dialog).getByRole("button", { name: "Guardar cambios" }),
		);

		expect(await screen.findByText("Portal renovado")).toBeTruthy();
		expect(screen.queryByText("Rediseño del portal web")).toBeNull();
	});

	it("removes an edited project that no longer matches the filter and focuses the grid", async () => {
		const user = userEvent.setup();
		renderProjectsView();
		await waitForGrid();

		await user.type(
			screen.getByPlaceholderText("Buscar proyectos..."),
			"Rediseño",
		);
		expect(screen.getAllByRole("article")).toHaveLength(1);

		const card = cardFor("Rediseño del portal web");
		await user.click(
			within(card).getByRole("button", { name: "Acciones del proyecto" }),
		);
		await user.click(screen.getByRole("menuitem", { name: "Editar" }));

		const dialog = screen.getByRole("dialog", { name: "Editar proyecto" });
		const name = within(dialog).getByLabelText("Nombre");
		await user.clear(name);
		await user.type(name, "Portal renovado");
		await user.click(
			within(dialog).getByRole("button", { name: "Siguiente" }),
		);
		await user.click(
			within(dialog).getByRole("button", { name: "Guardar cambios" }),
		);

		await waitFor(() =>
			expect(screen.queryByText("Rediseño del portal web")).toBeNull(),
		);
		expect(screen.queryByText("Portal renovado")).toBeNull();
		expect(screen.queryAllByRole("article")).toHaveLength(0);
		await waitFor(() =>
			expect(document.activeElement).toBe(gridContainer()),
		);
	});

	it("finishes a project after confirmation and marks it as finished", async () => {
		const user = userEvent.setup();
		renderProjectsView();
		await waitForGrid();

		const card = cardFor("Migración de base de datos");
		await user.click(
			within(card).getByRole("button", { name: "Acciones del proyecto" }),
		);
		await user.click(screen.getByRole("menuitem", { name: "Finalizar" }));

		const dialog = screen.getByRole("dialog", { name: "Finalizar proyecto" });
		await user.click(within(dialog).getByRole("button", { name: "Finalizar" }));

		await waitFor(() =>
			expect(
				within(cardFor("Migración de base de datos")).getByText("Finalizado"),
			).toBeTruthy(),
		);
		await waitFor(() =>
			expect(document.activeElement).toBe(gridContainer()),
		);
	});

	it("deletes a project after confirmation and moves the focus to the grid", async () => {
		const user = userEvent.setup();
		renderProjectsView();
		await waitForGrid();

		const card = cardFor("App móvil Worklyst");
		await user.click(
			within(card).getByRole("button", { name: "Acciones del proyecto" }),
		);
		await user.click(screen.getByRole("menuitem", { name: "Eliminar" }));

		const dialog = screen.getByRole("dialog", { name: "Eliminar proyecto" });
		await user.click(within(dialog).getByRole("button", { name: "Eliminar" }));

		await waitFor(() =>
			expect(screen.queryByText("App móvil Worklyst")).toBeNull(),
		);
		expect(screen.getAllByRole("article")).toHaveLength(5);
		await waitFor(() =>
			expect(document.activeElement).toBe(gridContainer()),
		);
	});
});
