import { afterEach, describe, expect, it, vi } from "vitest";
import { api } from "#/lib/api";
import { groupsApi } from "#/lib/groups/groups-api";
import { BackendGroupSchema, GroupsError } from "#/lib/groups/types";

// Adaptador real de grupos; se espía la instancia axios (sin red).

function backendGroup() {
	return BackendGroupSchema.parse({
		id: "g1",
		nombre: "Grupo base",
		descripcion: "Descripción base",
		creador: "Ada Lovelace",
		estado: "activo",
		creado_en: "2026-01-01",
		total_miembros: 3,
		total_proyectos: 2,
	});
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

describe("groupsApi.list", () => {
	it("list() parses and maps the groups contract", async () => {
		const get = vi.spyOn(api, "get").mockResolvedValue({
			data: [backendGroup()],
		});

		const result = await groupsApi.list();

		expect(get).toHaveBeenCalledWith("/api/groups");
		expect(result[0]).toEqual({
			id: "g1",
			nombre: "Grupo base",
			descripcion: "Descripción base",
			creador: "Ada Lovelace",
			creadoEn: "2026-01-01",
			totalMiembros: 3,
			totalProyectos: 2,
		});
	});

	it("list() rejects with a normalized network error", async () => {
		vi.spyOn(api, "get").mockRejectedValue(networkError);

		await expect(groupsApi.list()).rejects.toMatchObject({
			code: "network",
			status: 0,
			message:
				"No pudimos conectar con el servidor. Revisa tu conexión e inténtalo de nuevo.",
		});
	});
});

describe("groupsApi.create", () => {
	it("create() posts nombre, descripcion and miembros and maps the response", async () => {
		const post = vi.spyOn(api, "post").mockResolvedValue({
			data: {
				mensaje: "Grupo creado",
				grupo: {
					id: "g1",
					nombre: "Grupo base",
					descripcion: "Descripción base",
					creador: "Ada Lovelace",
					estado: "activo",
					creado_en: "2026-01-01",
				},
			},
		});

		const created = await groupsApi.create({
			nombre: "Grupo base",
			descripcion: "Descripción base",
			memberIds: ["user-1", "user-2"],
		});

		expect(post).toHaveBeenCalledWith("/api/groups", {
			nombre: "Grupo base",
			descripcion: "Descripción base",
			miembros: ["user-1", "user-2"],
		});
		// La creación no trae contadores: quedan en 0 hasta el próximo listado.
		expect(created).toEqual({
			id: "g1",
			nombre: "Grupo base",
			descripcion: "Descripción base",
			creador: "Ada Lovelace",
			creadoEn: "2026-01-01",
			totalMiembros: 0,
			totalProyectos: 0,
		});
	});

	it("create() maps missing name as missing_name", async () => {
		vi.spyOn(api, "post").mockRejectedValue(
			httpError(400, "El nombre del grupo es obligatorio"),
		);

		const error = await groupsApi
			.create({ nombre: "", descripcion: "" })
			.catch((e) => e);

		expect(error).toBeInstanceOf(GroupsError);
		expect(error.code).toBe("missing_name");
		expect(error.status).toBe(400);
		expect(error.message).toBe("El nombre del grupo es obligatorio");
	});
});

describe("groupsApi.getDetail", () => {
	it("getDetail() fetches the group with its members and maps them", async () => {
		const get = vi.spyOn(api, "get").mockResolvedValue({
			data: {
				...backendGroup(),
				miembros: [
					{
						id: "u1",
						nombre: "Ada Lovelace",
						email: "ada@worklyst.com",
						fecha_union: "2026-01-02",
					},
					{
						id: "u2",
						nombre: "Alan Turing",
						email: "alan@worklyst.com",
						fecha_union: "2026-01-03",
					},
				],
			},
		});

		const detail = await groupsApi.getDetail("g1");

		expect(get).toHaveBeenCalledWith("/api/groups/g1");
		expect(detail).toEqual({
			id: "g1",
			nombre: "Grupo base",
			descripcion: "Descripción base",
			creador: "Ada Lovelace",
			creadoEn: "2026-01-01",
			totalMiembros: 3,
			totalProyectos: 2,
			miembros: [
				{ id: "u1", nombre: "Ada Lovelace", email: "ada@worklyst.com" },
				{ id: "u2", nombre: "Alan Turing", email: "alan@worklyst.com" },
			],
		});
	});

	it("getDetail() rejects with a normalized not_found error", async () => {
		vi.spyOn(api, "get").mockRejectedValue(
			httpError(404, "Grupo no encontrado o no activo"),
		);

		const error = await groupsApi.getDetail("g404").catch((e) => e);

		expect(error).toBeInstanceOf(GroupsError);
		expect(error.code).toBe("not_found");
		expect(error.status).toBe(404);
		expect(error.message).toBe("Grupo no encontrado o no activo");
	});
});
