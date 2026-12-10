import {
	RouterProvider,
	createMemoryHistory,
	createRootRoute,
	createRoute,
	createRouter,
} from "@tanstack/react-router";
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { Sidebar } from "#/components/layout/sidebar";
import { useActiveProjectStore } from "#/stores/active-project-store";
import { useAuthStore } from "#/stores/auth-store";

function renderSidebar(initialPath = "/") {
	const rootRoute = createRootRoute({ component: Sidebar });
	const indexPath = createRoute({
		getParentRoute: () => rootRoute,
		path: "/",
		component: () => null,
	});
	const projectsPath = createRoute({
		getParentRoute: () => rootRoute,
		path: "/projects",
		component: () => null,
	});
	const projectDetailPath = createRoute({
		getParentRoute: () => rootRoute,
		path: "/projects/$projectId",
		component: () => null,
	});
	const groupsPath = createRoute({
		getParentRoute: () => rootRoute,
		path: "/groups",
		component: () => null,
	});
	const messagesPath = createRoute({
		getParentRoute: () => rootRoute,
		path: "/messages",
		component: () => null,
	});
	const settingsPath = createRoute({
		getParentRoute: () => rootRoute,
		path: "/settings",
		component: () => null,
	});
	const signinPath = createRoute({
		getParentRoute: () => rootRoute,
		path: "/auth/signin",
		component: () => null,
	});
	const routeTree = rootRoute.addChildren([
		indexPath,
		projectsPath,
		projectDetailPath,
		groupsPath,
		messagesPath,
		settingsPath,
		signinPath,
	]);
	const router = createRouter({
		routeTree,
		history: createMemoryHistory({ initialEntries: [initialPath] }),
	});

	render(<RouterProvider router={router} />);
	return router;
}

beforeEach(() => {
	localStorage.clear();
	useAuthStore.setState({ token: null, user: null, status: "guest" });
	useActiveProjectStore.setState({ activeProject: null });
});

afterEach(() => {
	cleanup();
});

describe("Sidebar identity", () => {
	it("shows the name, email and initials from the session", async () => {
		useAuthStore.setState({
			token: "token-1",
			user: { id: "1", email: "ada@worklyst.com", nombre: "Ada Lovelace" },
			status: "authenticated",
		});

		renderSidebar();

		expect(await screen.findByText("Ada Lovelace")).toBeTruthy();
		expect(screen.getByText("ada@worklyst.com")).toBeTruthy();
		expect(screen.getByText("AL")).toBeTruthy();
	});

	it("derives the visible name from the email when the name is missing", async () => {
		useAuthStore.setState({
			token: "token-1",
			user: { id: "1", email: "ada@worklyst.com" },
			status: "authenticated",
		});

		renderSidebar();

		expect(await screen.findByText("Ada")).toBeTruthy();
		expect(screen.getByText("ada@worklyst.com")).toBeTruthy();
		expect(screen.getByText("A")).toBeTruthy();
	});

	it("falls back to Guest without a session and hides the email line", async () => {
		renderSidebar();

		expect(await screen.findByText("Invitado")).toBeTruthy();
		expect(screen.queryByText(/@/)).toBeNull();
		expect(screen.getByText("I")).toBeTruthy();
	});
});

describe("Sidebar subruta de proyecto", () => {
	beforeEach(() => {
		useActiveProjectStore.setState({ activeProject: null });
	});

	it("marks the projects list as fully active on /projects", async () => {
		renderSidebar("/projects");

		const projectsLink = await screen.findByRole("link", {
			name: "Mis Proyectos",
		});
		expect(projectsLink.getAttribute("aria-current")).toBe("page");
		expect(screen.queryByTestId("sidebar-projects-parent")).toBeNull();
		expect(screen.queryByTestId("sidebar-project-child")).toBeNull();
	});

	it("shows the parent style and a child row on a project detail", async () => {
		renderSidebar("/projects/abc");

		const child = await screen.findByTestId("sidebar-project-child");
		expect(child).toBeTruthy();

		const parent = screen.getByTestId("sidebar-projects-parent");
		expect(parent.getAttribute("data-parent-active")).toBe("true");

		const projectsLink = screen.getByRole("link", { name: "Mis Proyectos" });
		expect(projectsLink.getAttribute("aria-current")).toBeNull();

		// Con el store vacío la fila hija muestra el skeleton, no un nombre.
		expect(child.textContent?.trim() ?? "").toBe("");
	});

	it("shows the current project name in the child row", async () => {
		useActiveProjectStore.setState({
			activeProject: { id: "abc", nombre: "App Worklyst" },
		});

		renderSidebar("/projects/abc");

		const child = await screen.findByTestId("sidebar-project-child");
		expect(child.textContent).toContain("App Worklyst");
		expect(child.getAttribute("aria-current")).toBe("page");
		expect(
			screen.getByTestId("sidebar-projects-parent").getAttribute("data-parent-active"),
		).toBe("true");
	});

	it("keeps the child row in sync when the project changes", async () => {
		useActiveProjectStore.setState({
			activeProject: { id: "abc", nombre: "Alpha" },
		});

		renderSidebar("/projects/abc");

		expect(await screen.findByText("Alpha")).toBeTruthy();

		// El id del nuevo proyecto no coincide con la URL: vuelve el skeleton.
		act(() => {
			useActiveProjectStore.setState({
				activeProject: { id: "xyz", nombre: "Beta" },
			});
		});

		const child = screen.getByTestId("sidebar-project-child");
		expect(screen.queryByText("Beta")).toBeNull();
		expect(child.textContent?.trim() ?? "").toBe("");
	});
});
