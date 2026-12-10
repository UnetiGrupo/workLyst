import {
	Outlet,
	RouterProvider,
	createMemoryHistory,
	createRootRoute,
	createRoute,
	createRouter,
} from "@tanstack/react-router";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { groupsService } from "#/lib/groups/groups-api";
import { GroupsError, type Group } from "#/lib/groups/types";
import { GroupsView } from "#/routes/groups";
import { useAuthStore } from "#/stores/auth-store";

// Integración de la vista: el servicio singleton se doble con `vi.spyOn`
// sobre un seed en memoria (sin red y sin dependencia del entorno).

function seedGroups(): Group[] {
	return [
		{
			id: "g1",
			nombre: "Grupo de diseño",
			descripcion: "Espacio para compartir avances de diseño.",
			creador: "Ana Torres",
			creadoEn: "2026-05-26",
			totalMiembros: 3,
			totalProyectos: 2,
		},
		{
			id: "g2",
			nombre: "App móvil",
			descripcion: null,
			creador: null,
			creadoEn: "2026-06-12",
			totalMiembros: 5,
			totalProyectos: 1,
		},
	];
}

let records: Group[];

function SigninMarker() {
	return <div>Iniciar sesión</div>;
}

function renderGroupsView() {
	const rootRoute = createRootRoute({
		component: () => <Outlet />,
	});
	const groupsRoute = createRoute({
		getParentRoute: () => rootRoute,
		path: "/groups",
		component: GroupsView,
	});
	const signinRoute = createRoute({
		getParentRoute: () => rootRoute,
		path: "/auth/signin",
		component: SigninMarker,
	});
	const routeTree = rootRoute.addChildren([groupsRoute, signinRoute]);
	const router = createRouter({
		routeTree,
		history: createMemoryHistory({ initialEntries: ["/groups"] }),
	});

	render(<RouterProvider router={router} />);
	return router;
}

beforeEach(() => {
	globalThis.localStorage?.clear();
	records = seedGroups();

	vi.spyOn(groupsService, "list").mockImplementation(async () =>
		records.map((record) => ({ ...record })),
	);
	vi.spyOn(groupsService, "create").mockImplementation(async (input) => {
		const created: Group = {
			id: `n${records.length + 1}`,
			nombre: input.nombre,
			descripcion: input.descripcion.length > 0 ? input.descripcion : null,
			creador: null,
			creadoEn: "2026-06-15",
			totalMiembros: 0,
			totalProyectos: 0,
		};
		records.push(created);
		return created;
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

describe("GroupsView guard", () => {
	it("redirects a guest to the sign-in page", async () => {
		useAuthStore.setState({ token: null, user: null, status: "guest" });
		renderGroupsView();

		await screen.findByText("Iniciar sesión");
		expect(screen.queryByRole("heading", { name: "Grupos" })).toBeNull();
	});
});

describe("GroupsView listing", () => {
	it("renders the groups from the service", async () => {
		renderGroupsView();

		await screen.findByText("Grupo de diseño");

		const cards = screen.getAllByTestId("group-card");
		expect(cards).toHaveLength(2);
		expect(screen.getByText("Grupo de diseño")).toBeTruthy();
		expect(screen.getByText("App móvil")).toBeTruthy();
		expect(screen.getByText("3 Miembros")).toBeTruthy();
		expect(screen.getByText("2 Proyectos")).toBeTruthy();
		expect(screen.getByText("1 Proyecto")).toBeTruthy();
		expect(screen.getByText("Creado por Ana Torres")).toBeTruthy();
	});

	it("shows the empty state when there are no groups", async () => {
		records = [];
		renderGroupsView();

		expect(await screen.findByText("No hay grupos todavía")).toBeTruthy();
		expect(screen.queryAllByTestId("group-card")).toHaveLength(0);
	});

	it("filters the grid live by name", async () => {
		const user = userEvent.setup();
		renderGroupsView();
		await screen.findByText("Grupo de diseño");

		await user.type(screen.getByPlaceholderText("Buscar grupos..."), "diseño");

		expect(screen.getByText("Grupo de diseño")).toBeTruthy();
		expect(screen.queryByText("App móvil")).toBeNull();
	});

	it("shows a no-results message when the filter matches nothing", async () => {
		const user = userEvent.setup();
		renderGroupsView();
		await screen.findByText("Grupo de diseño");

		await user.type(screen.getByPlaceholderText("Buscar grupos..."), "zzz");

		expect(screen.getByText("No encontramos grupos con ese nombre.")).toBeTruthy();
		expect(screen.queryAllByTestId("group-card")).toHaveLength(0);
	});
});

describe("GroupsView mutations", () => {
	it("opens the modal and creates a group", async () => {
		const user = userEvent.setup();
		renderGroupsView();
		await screen.findByText("Grupo de diseño");

		await user.click(screen.getByRole("button", { name: "Nuevo grupo" }));

		const dialog = screen.getByRole("dialog", { name: "Nuevo grupo" });
		expect(dialog).toBeTruthy();

		await user.type(screen.getByLabelText("Nombre"), "Grupo nuevo");
		await user.click(screen.getByRole("button", { name: "Crear grupo" }));

		expect(groupsService.create).toHaveBeenCalledWith(
			expect.objectContaining({ nombre: "Grupo nuevo" }),
		);
		// Tras crear, el listado se refresca y la tarjeta nueva aparece.
		expect(await screen.findByText("Grupo nuevo")).toBeTruthy();
		expect(screen.queryByRole("dialog", { name: "Nuevo grupo" })).toBeNull();
	});

	it("opens the modal from the empty state", async () => {
		records = [];
		const user = userEvent.setup();
		renderGroupsView();

		await user.click(
			await screen.findByRole("button", { name: "Crear primer grupo" }),
		);

		expect(screen.getByRole("dialog", { name: "Nuevo grupo" })).toBeTruthy();
	});

	it("keeps the modal open with the error when the creation fails", async () => {
		vi.spyOn(groupsService, "create").mockRejectedValue(
			new GroupsError("unknown", "Algo salió mal. Inténtalo de nuevo más tarde.", 500),
		);
		const user = userEvent.setup();
		renderGroupsView();
		await screen.findByText("Grupo de diseño");

		await user.click(screen.getByRole("button", { name: "Nuevo grupo" }));
		await user.type(screen.getByLabelText("Nombre"), "Grupo nuevo");
		await user.click(screen.getByRole("button", { name: "Crear grupo" }));

		await waitFor(() => expect(screen.getByRole("alert")).toBeTruthy());
		expect(screen.getByRole("alert").textContent).toContain("Algo salió mal");
		// El modal sigue abierto: el formulario no se pierde.
		expect(screen.getByRole("dialog", { name: "Nuevo grupo" })).toBeTruthy();
	});
});
