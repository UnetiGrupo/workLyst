import { afterEach, describe, expect, it, vi } from "vitest";
import { api } from "#/lib/api";
import {
	type BackendProject,
	projectsApi,
	toUiProject,
} from "#/lib/projects/projects-api";
import { ProjectsError } from "#/lib/projects/types";

// Adaptador real de proyectos y fábrica; se espía la instancia axios (sin red).

function backendProject(
	overrides: Partial<BackendProject> = {},
): BackendProject {
	return {
		id: "p1",
		nombre: "Proyecto base",
		descripcion: "Descripción base",
		creadorId: "user-123",
		estado: "active",
		creadoEn: "2026-01-01",
		actualizadoEn: "2026-01-02",
		rol: "owner",
		totalTareas: 5,
		tareasCompletadas: 2,
		...overrides,
	};
}

/** Error de red: sin `response`, con `request`. */
const networkError = { request: {}, message: "Network Error" };

/** Error con respuesta HTTP del backend. */
function httpError(status: number, mensaje?: string) {
	return {
		response: { status, data: mensaje === undefined ? {} : { mensaje } },
	};
}

afterEach(() => {
	vi.restoreAllMocks();
});

describe("toUiProject", () => {
	it("maps the contract fields to the UI model one to one", () => {
		const ui = toUiProject(backendProject());

		expect(ui).toEqual({
			id: "p1",
			nombre: "Proyecto base",
			descripcion: "Descripción base",
			estado: "active",
			creadorId: "user-123",
			creadorNombre: "",
			creadoEn: "2026-01-01",
			actualizadoEn: "2026-01-02",
			progreso: { completadas: 2, total: 5 },
		});
	});

	it("drops the contract-only rol field", () => {
		const ui = toUiProject(backendProject({ rol: "member" }));
		expect(ui).not.toHaveProperty("rol");
	});

	it("maps the nested progreso from the list endpoint", () => {
		const ui = toUiProject(
			backendProject({ progreso: { completadas: 3, total: 7 } }),
		);

		expect(ui.progreso).toEqual({ completadas: 3, total: 7 });
	});

	it("prefers the nested progreso over the flat totals", () => {
		const ui = toUiProject(
			backendProject({
				progreso: { completadas: 3, total: 7 },
				totalTareas: 9,
				tareasCompletadas: 4,
			}),
		);

		expect(ui.progreso).toEqual({ completadas: 3, total: 7 });
	});

	it("returns undefined progreso when neither shape is present", () => {
		const ui = toUiProject(
			backendProject({
				totalTareas: undefined,
				tareasCompletadas: undefined,
			}),
		);

		expect(ui.progreso).toBeUndefined();
	});
});

describe("projectsApi.list", () => {
	it("GETs /api/projects and maps the direct array (no envelope)", async () => {
		const get = vi.spyOn(api, "get").mockImplementation(async (url: string) => {
			if (url === "/api/projects") {
				return { data: [backendProject()] };
			}
			if (url === "/api/users/user-123") {
				return { data: { id: "user-123", usuario: "Ada Lovelace", email: "ada@example.com" } };
			}
			throw new Error(`Unexpected GET ${url}`);
		});

		const projects = await projectsApi.list();

		expect(get).toHaveBeenCalledWith("/api/projects");
		expect(projects).toEqual([
			{
				...toUiProject(backendProject()),
				creadorNombre: "Ada Lovelace",
			},
		]);
	});

	it("list() keeps the nested progreso of the contract", async () => {
		vi.spyOn(api, "get").mockImplementation(async (url: string) => {
			if (url === "/api/projects") {
				return {
					data: [
						backendProject({
							progreso: { completadas: 1, total: 4 },
							totalTareas: undefined,
							tareasCompletadas: undefined,
						}),
					],
				};
			}
			if (url === "/api/users/user-123") {
				return { data: { id: "user-123", usuario: "Ada Lovelace", email: "ada@example.com" } };
			}
			throw new Error(`Unexpected GET ${url}`);
		});

		const projects = await projectsApi.list();

		expect(projects[0]?.progreso).toEqual({ completadas: 1, total: 4 });
	});

	it("translates a 403 without leaking the backend detail", async () => {
		vi.spyOn(api, "get").mockRejectedValue(
			httpError(403, "API Key (x-api-key) inválida"),
		);

		const error = await projectsApi.list().catch((e) => e);

		expect(error).toBeInstanceOf(ProjectsError);
		expect(error.code).toBe("api_key");
		expect(error.status).toBe(403);
		expect(error.message).not.toContain("x-api-key");
	});
});

describe("projectsApi.create", () => {
	it("POSTs `{ nombre, descripcion }` and unwraps `{ mensaje, proyecto }`", async () => {
		const post = vi.spyOn(api, "post").mockResolvedValue({
			data: { mensaje: "Proyecto creado", proyecto: backendProject() },
		});

		const project = await projectsApi.create({
			nombre: "Nuevo",
			descripcion: "Descripción",
		});

		expect(post).toHaveBeenCalledWith("/api/projects", {
			nombre: "Nuevo",
			descripcion: "Descripción",
		});
		expect(project).toMatchObject({ id: "p1", nombre: "Proyecto base" });
	});
});

describe("projectsApi.update", () => {
	it("PUTs the editable fields and resolves void on `{ mensaje }`", async () => {
		const put = vi
			.spyOn(api, "put")
			.mockResolvedValue({ data: { mensaje: "Proyecto actualizado" } });

		await expect(
			projectsApi.update("p1", {
				nombre: "Editado",
				descripcion: "Nueva",
			}),
		).resolves.toBeUndefined();

		expect(put).toHaveBeenCalledWith("/api/projects/p1", {
			nombre: "Editado",
			descripcion: "Nueva",
		});
	});
});

describe("projectsApi.finish", () => {
	it("PATCHes the finish endpoint and resolves void on `{ mensaje }`", async () => {
		const patch = vi
			.spyOn(api, "patch")
			.mockResolvedValue({ data: { mensaje: "Proyecto finalizado" } });

		await expect(projectsApi.finish("p1")).resolves.toBeUndefined();

		expect(patch).toHaveBeenCalledWith("/api/projects/p1/finish");
	});
});

describe("projectsApi.remove", () => {
	it("DELETEs and resolves void on `{ mensaje }`", async () => {
		const del = vi
			.spyOn(api, "delete")
			.mockResolvedValue({ data: { mensaje: "Proyecto eliminado" } });

		await expect(projectsApi.remove("p1")).resolves.toBeUndefined();
		expect(del).toHaveBeenCalledWith("/api/projects/p1");
	});
});

describe("projectsApi error translation", () => {
	it("maps 400 to missing_name preserving the contract message", async () => {
		vi.spyOn(api, "post").mockRejectedValue(
			httpError(400, "El nombre del proyecto es obligatorio"),
		);

		await expect(
			projectsApi.create({ nombre: "", descripcion: "" }),
		).rejects.toMatchObject({
			code: "missing_name",
			status: 400,
			message: "El nombre del proyecto es obligatorio",
		});
	});

	it("maps 400 without a backend message to the default Spanish message", async () => {
		vi.spyOn(api, "put").mockRejectedValue(httpError(400));

		await expect(
			projectsApi.update("p1", { nombre: "", descripcion: "" }),
		).rejects.toMatchObject({
			code: "missing_name",
			status: 400,
			message: "El nombre del proyecto es obligatorio",
		});
	});

	it("maps 404 to not_found preserving the contract message", async () => {
		vi.spyOn(api, "delete").mockRejectedValue(
			httpError(404, "Proyecto no encontrado"),
		);

		await expect(projectsApi.remove("missing")).rejects.toMatchObject({
			code: "not_found",
			status: 404,
			message: "Proyecto no encontrado",
		});
	});

	it("maps 404 without a backend message to the default Spanish message", async () => {
		vi.spyOn(api, "patch").mockRejectedValue(httpError(404));

		await expect(projectsApi.finish("missing")).rejects.toMatchObject({
			code: "not_found",
			status: 404,
			message: "Proyecto no encontrado",
		});
	});

	it("maps 401 to session", async () => {
		vi.spyOn(api, "get").mockRejectedValue(httpError(401, "Sesión no válida"));

		await expect(projectsApi.list()).rejects.toMatchObject({
			code: "session",
			status: 401,
		});
	});

	it("maps 403 to api_key with a generic message", async () => {
		vi.spyOn(api, "get").mockRejectedValue(
			httpError(403, "API Key (x-api-key) inválida"),
		);

		const error = await projectsApi.list().catch((e) => e);

		expect(error.code).toBe("api_key");
		expect(error.status).toBe(403);
		expect(error.message).not.toContain("x-api-key");
	});

	it("maps a network error to network with status 0", async () => {
		vi.spyOn(api, "get").mockRejectedValue(networkError);

		await expect(projectsApi.list()).rejects.toMatchObject({
			code: "network",
			status: 0,
			message:
				"No pudimos conectar con el servidor. Revisa tu conexión e inténtalo de nuevo.",
		});
	});

	it("maps any other status to unknown", async () => {
		vi.spyOn(api, "get").mockRejectedValue(httpError(500, "Internal"));

		await expect(projectsApi.list()).rejects.toMatchObject({
			code: "unknown",
			status: 500,
		});
	});

	it("returns the same ProjectsError when given one", async () => {
		const original = new ProjectsError("not_found", "m", 404);
		vi.spyOn(api, "get").mockRejectedValue(original);

		await expect(projectsApi.list()).rejects.toBe(original);
	});
});
