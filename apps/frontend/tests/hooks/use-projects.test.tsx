import { act, renderHook, waitFor } from "@testing-library/react";
import { StrictMode } from "react";
import { afterEach, describe, expect, it, type Mock, vi } from "vitest";

import { useProjects } from "#/hooks/use-projects";
import type { ProjectsService } from "#/lib/projects/projects-api";
import { type Project, ProjectsError } from "#/lib/projects/types";

// Doble del servicio inyectado en el hook: ninguna llamada toca el mock real.

type ServiceDouble = ProjectsService & {
	list: Mock;
	create: Mock;
	update: Mock;
	finish: Mock;
	remove: Mock;
};

function makeProject(overrides: Partial<Project> = {}): Project {
	return {
		id: "p1",
		nombre: "Proyecto uno",
		descripcion: "",
		estado: "active",
		creadorId: "user-123",
		creadorNombre: "Ada Lovelace",
		creadoEn: "2026-06-01",
		actualizadoEn: "2026-06-01",
		...overrides,
	};
}

function makeService(projects: Project[] = []): ServiceDouble {
	return {
		list: vi.fn().mockResolvedValue(projects),
		create: vi.fn(),
		update: vi.fn(),
		finish: vi.fn(),
		remove: vi.fn(),
	};
}

function deferred<T>() {
	let resolve!: (value: T) => void;
	let reject!: (reason?: unknown) => void;
	const promise = new Promise<T>((res, rej) => {
		resolve = res;
		reject = rej;
	});
	return { promise, resolve, reject };
}

const alfa = makeProject({ id: "a", nombre: "Alfa", estado: "active" });
const beta = makeProject({ id: "b", nombre: "Beta", estado: "active" });
const gamma = makeProject({ id: "c", nombre: "Gamma", estado: "finished" });

afterEach(() => {
	vi.restoreAllMocks();
});

describe("useProjects load", () => {
	it("loads the list on mount and reaches ready", async () => {
		const service = makeService([alfa]);
		const { result } = renderHook(() => useProjects(service));

		expect(result.current.listStatus).toBe("loading");
		await waitFor(() => expect(result.current.listStatus).toBe("ready"));

		expect(result.current.projects).toEqual([alfa]);
		expect(service.list).toHaveBeenCalledTimes(1);
	});

	it("stays loading until the request resolves", async () => {
		const pending = deferred<Project[]>();
		const service = makeService();
		service.list.mockReturnValue(pending.promise);

		const { result } = renderHook(() => useProjects(service));
		expect(result.current.listStatus).toBe("loading");

		await act(async () => {
			pending.resolve([alfa]);
		});
		await waitFor(() => expect(result.current.listStatus).toBe("ready"));
	});

	it("requests the list once under StrictMode", async () => {
		const service = makeService([alfa]);
		renderHook(() => useProjects(service), { wrapper: StrictMode });

		await waitFor(() => expect(service.list).toHaveBeenCalled());
		expect(service.list).toHaveBeenCalledTimes(1);
	});

	it.each([
		[
			"401",
			new ProjectsError(
				"session",
				"Tu sesión no es válida. Inicia sesión de nuevo.",
				401,
			),
		],
		[
			"403",
			new ProjectsError(
				"api_key",
				"Algo salió mal. Inténtalo de nuevo más tarde.",
				403,
			),
		],
		[
			"network",
			new ProjectsError(
				"network",
				"No pudimos conectar con el servidor. Revisa tu conexión e inténtalo de nuevo.",
				0,
			),
		],
	])("surfaces a friendly message on a %s list failure", async (_label, error) => {
		const service = makeService();
		service.list.mockRejectedValue(error);

		const { result } = renderHook(() => useProjects(service));
		await waitFor(() => expect(result.current.listStatus).toBe("error"));

		expect(result.current.listError).toBe(error.message);
	});
});

describe("useProjects filters", () => {
	it("filters visible projects by search and status", async () => {
		const service = makeService([alfa, beta, gamma]);
		const { result } = renderHook(() => useProjects(service));
		await waitFor(() => expect(result.current.listStatus).toBe("ready"));

		expect(result.current.visibleProjects.map((project) => project.id)).toEqual([
			"a",
			"b",
			"c",
		]);

		act(() => result.current.setSearch("bet"));
		expect(result.current.visibleProjects.map((project) => project.id)).toEqual([
			"b",
		]);

		act(() => result.current.setSearch(""));
		act(() => result.current.setStatus("finished"));
		expect(result.current.visibleProjects.map((project) => project.id)).toEqual([
			"c",
		]);
		expect(result.current.hasNoResults).toBe(false);
	});

	it("counts active refinements and clears every filter", async () => {
		const service = makeService([alfa, beta, gamma]);
		const { result } = renderHook(() => useProjects(service));
		await waitFor(() => expect(result.current.listStatus).toBe("ready"));

		expect(result.current.activeRefinementCount).toBe(0);

		act(() => result.current.setSearch("Alfa"));
		expect(result.current.activeRefinementCount).toBe(0);

		act(() => result.current.setStatus("active"));
		expect(result.current.activeRefinementCount).toBe(1);

		act(() => result.current.clearFilters());
		expect(result.current.filters).toEqual({ search: "", status: "todos" });
		expect(result.current.activeRefinementCount).toBe(0);
		expect(result.current.visibleProjects).toHaveLength(3);
	});

	it("distinguishes an empty workspace from no filter results", async () => {
		const emptyService = makeService();
		const empty = renderHook(() => useProjects(emptyService));
		await waitFor(() => expect(empty.result.current.listStatus).toBe("ready"));
		expect(empty.result.current.isEmpty).toBe(true);
		expect(empty.result.current.hasNoResults).toBe(false);

		const service = makeService([alfa, beta, gamma]);
		const { result } = renderHook(() => useProjects(service));
		await waitFor(() => expect(result.current.listStatus).toBe("ready"));

		act(() => result.current.setSearch("zzz"));
		expect(result.current.isEmpty).toBe(false);
		expect(result.current.hasNoResults).toBe(true);
	});
});

describe("useProjects overlays", () => {
	it("opens the drawer, the modal and the confirmation dialog", async () => {
		const service = makeService([alfa]);
		const { result } = renderHook(() => useProjects(service));
		await waitFor(() => expect(result.current.listStatus).toBe("ready"));

		act(() => result.current.openDrawer());
		expect(result.current.drawerOpen).toBe(true);
		act(() => result.current.closeDrawer());
		expect(result.current.drawerOpen).toBe(false);

		act(() => result.current.openCreateModal());
		expect(result.current.modal).toEqual({ mode: "create", project: null });
		act(() => result.current.openEditModal(alfa));
		expect(result.current.modal).toEqual({ mode: "edit", project: alfa });
		act(() => result.current.closeModal());
		expect(result.current.modal).toBeNull();

		act(() => result.current.openFinishConfirm(alfa));
		expect(result.current.confirm).toEqual({ action: "finish", project: alfa });
		act(() => result.current.openDeleteConfirm(alfa));
		expect(result.current.confirm).toEqual({ action: "delete", project: alfa });
		act(() => result.current.closeConfirm());
		expect(result.current.confirm).toBeNull();
	});
});

describe("useProjects mutations", () => {
	it("creates a project through the service and reflects the response", async () => {
		const existing = makeProject({ id: "a", nombre: "Alfa" });
		const created = makeProject({ id: "new", nombre: "Nuevo" });
		const service = makeService([existing]);
		service.create.mockResolvedValue(created);

		const { result } = renderHook(() => useProjects(service));
		await waitFor(() => expect(result.current.listStatus).toBe("ready"));

		act(() => result.current.openCreateModal());
		await act(async () => {
			await result.current.submitForm({
				nombre: "Nuevo",
				descripcion: "",
				grupoId: "g1",
			});
		});

		expect(service.create).toHaveBeenCalledWith({
			nombre: "Nuevo",
			descripcion: "",
			grupoId: "g1",
		});
		expect(result.current.projects.map((project) => project.id)).toEqual([
			"a",
			"new",
		]);
		expect(result.current.modal).toBeNull();
	});

	it("edits a project and reflects the values locally", async () => {
		const project = makeProject({ id: "a", nombre: "Alfa" });
		const service = makeService([project]);
		service.update.mockResolvedValue(undefined);

		const { result } = renderHook(() => useProjects(service));
		await waitFor(() => expect(result.current.listStatus).toBe("ready"));

		act(() => result.current.openEditModal(project));
		await act(async () => {
			await result.current.submitForm({
				nombre: "Alfa editada",
				descripcion: "Descripción nueva",
			});
		});

		expect(service.update).toHaveBeenCalledWith("a", {
			nombre: "Alfa editada",
			descripcion: "Descripción nueva",
		});
		expect(result.current.projects[0]).toEqual({
			...project,
			nombre: "Alfa editada",
			descripcion: "Descripción nueva",
		});
	});

	it("finishes a project and marks it locally as finished", async () => {
		const project = makeProject({ id: "a", estado: "active" });
		const service = makeService([project]);
		service.finish.mockResolvedValue(undefined);

		const { result } = renderHook(() => useProjects(service));
		await waitFor(() => expect(result.current.listStatus).toBe("ready"));

		act(() => result.current.openFinishConfirm(project));
		await act(async () => {
			await result.current.confirmAction();
		});

		expect(service.finish).toHaveBeenCalledWith("a");
		expect(result.current.projects).toHaveLength(1);
		expect(result.current.projects[0].estado).toBe("finished");
		expect(result.current.confirm).toBeNull();
	});

	it("removes a project from the list", async () => {
		const project = makeProject({ id: "a" });
		const service = makeService([project]);
		service.remove.mockResolvedValue(undefined);

		const { result } = renderHook(() => useProjects(service));
		await waitFor(() => expect(result.current.listStatus).toBe("ready"));

		act(() => result.current.openDeleteConfirm(project));
		await act(async () => {
			await result.current.confirmAction();
		});

		expect(service.remove).toHaveBeenCalledWith("a");
		expect(result.current.projects).toHaveLength(0);
		expect(result.current.confirm).toBeNull();
	});
});

describe("useProjects form errors and pending states", () => {
	it("keeps the modal open and shows the error when create fails", async () => {
		const service = makeService();
		service.create.mockRejectedValue(
			new ProjectsError(
				"missing_name",
				"El nombre del proyecto es obligatorio",
				400,
			),
		);

		const { result } = renderHook(() => useProjects(service));
		await waitFor(() => expect(result.current.listStatus).toBe("ready"));

		act(() => result.current.openCreateModal());
		await act(async () => {
			await result.current.submitForm({ nombre: "Nuevo", descripcion: "" });
		});

		expect(result.current.modal).not.toBeNull();
		expect(result.current.formError).toBe("El nombre del proyecto es obligatorio");
		expect(result.current.formPending).toBe(false);
	});

	it("exposes a pending form while the create request is in flight", async () => {
		const service = makeService();
		const pending = deferred<Project>();
		service.create.mockReturnValue(pending.promise);

		const { result } = renderHook(() => useProjects(service));
		await waitFor(() => expect(result.current.listStatus).toBe("ready"));

		act(() => result.current.openCreateModal());
		let request: Promise<void> | undefined;
		act(() => {
			request = result.current.submitForm({ nombre: "Nuevo", descripcion: "" });
		});
		expect(result.current.formPending).toBe(true);

		await act(async () => {
			pending.resolve(makeProject({ id: "new" }));
			await request;
		});

		expect(result.current.formPending).toBe(false);
	});

	it("keeps the dialog open and shows the error when finish fails", async () => {
		const project = makeProject({ id: "a" });
		const service = makeService([project]);
		service.finish.mockRejectedValue(
			new ProjectsError("not_found", "Proyecto no encontrado", 404),
		);

		const { result } = renderHook(() => useProjects(service));
		await waitFor(() => expect(result.current.listStatus).toBe("ready"));

		act(() => result.current.openFinishConfirm(project));
		await act(async () => {
			await result.current.confirmAction();
		});

		expect(result.current.confirm).not.toBeNull();
		expect(result.current.confirmError).toBe("Proyecto no encontrado");
		expect(result.current.confirmPending).toBe(false);
		expect(result.current.projects[0].estado).toBe("active");
	});

	it("exposes a pending confirmation while the request is in flight", async () => {
		const project = makeProject({ id: "a" });
		const service = makeService([project]);
		const pending = deferred<void>();
		service.finish.mockReturnValue(pending.promise);

		const { result } = renderHook(() => useProjects(service));
		await waitFor(() => expect(result.current.listStatus).toBe("ready"));

		act(() => result.current.openFinishConfirm(project));
		let request: Promise<void> | undefined;
		act(() => {
			request = result.current.confirmAction();
		});
		expect(result.current.confirmPending).toBe(true);

		await act(async () => {
			pending.resolve();
			await request;
		});

		expect(result.current.confirmPending).toBe(false);
	});
});

describe("useProjects refresh", () => {
	it("refresh updates the projects without flashing the loading state", async () => {
		const service = makeService([alfa]);
		const { result } = renderHook(() => useProjects(service));
		await waitFor(() => expect(result.current.listStatus).toBe("ready"));

		const pending = deferred<Project[]>();
		service.list.mockReturnValue(pending.promise);

		await act(async () => {
			void result.current.refresh();
		});
		// Mientras el refetch está en vuelo la vista sigue lista, sin skeleton.
		expect(result.current.listStatus).toBe("ready");
		expect(result.current.projects).toEqual([alfa]);

		await act(async () => {
			pending.resolve([alfa, beta]);
		});
		expect(result.current.listStatus).toBe("ready");
		expect(result.current.projects).toEqual([alfa, beta]);
		expect(service.list).toHaveBeenCalledTimes(2);
	});

	it("refresh keeps the current data when it fails", async () => {
		const service = makeService([alfa]);
		const { result } = renderHook(() => useProjects(service));
		await waitFor(() => expect(result.current.listStatus).toBe("ready"));

		service.list.mockRejectedValue(
			new ProjectsError(
				"network",
				"No pudimos conectar con el servidor. Revisa tu conexión e inténtalo de nuevo.",
				0,
			),
		);
		await act(async () => {
			await result.current.refresh();
		});

		expect(result.current.listStatus).toBe("ready");
		expect(result.current.projects).toEqual([alfa]);
		expect(result.current.listError).toBeNull();
	});

	it("the latest refresh wins", async () => {
		const service = makeService([alfa]);
		const { result } = renderHook(() => useProjects(service));
		await waitFor(() => expect(result.current.listStatus).toBe("ready"));

		const first = deferred<Project[]>();
		const second = deferred<Project[]>();
		service.list
			.mockReturnValueOnce(first.promise)
			.mockReturnValueOnce(second.promise);

		let firstRefresh: Promise<void> | undefined;
		let secondRefresh: Promise<void> | undefined;
		await act(async () => {
			firstRefresh = result.current.refresh();
		});
		await act(async () => {
			secondRefresh = result.current.refresh();
		});

		await act(async () => {
			second.resolve([beta, gamma]);
			await secondRefresh;
		});
		expect(result.current.projects).toEqual([beta, gamma]);

		// El primer refetch llega tarde: no debe pisar los datos del último.
		await act(async () => {
			first.resolve([alfa]);
			await firstRefresh;
		});
		expect(result.current.projects).toEqual([beta, gamma]);
	});
});
