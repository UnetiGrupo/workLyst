import { act, renderHook, waitFor } from "@testing-library/react";
import { StrictMode } from "react";
import { afterEach, describe, expect, it, type Mock, vi } from "vitest";

import { useGroups } from "#/hooks/use-groups";
import type { GroupsService } from "#/lib/groups/groups-api";
import { GroupsError, type Group } from "#/lib/groups/types";

// Doble del servicio inyectado en el hook: ninguna llamada toca el servicio real.

type ServiceDouble = GroupsService & {
	list: Mock;
	getDetail: Mock;
	create: Mock;
};

function makeGroup(overrides: Partial<Group> = {}): Group {
	return {
		id: "g1",
		nombre: "Grupo uno",
		descripcion: "",
		creador: "Ada Lovelace",
		creadoEn: "2026-06-01",
		totalMiembros: 1,
		totalProyectos: 0,
		...overrides,
	};
}

function makeService(groups: Group[] = []): ServiceDouble {
	return {
		list: vi.fn().mockResolvedValue(groups),
		getDetail: vi.fn(),
		create: vi.fn(),
	};
}

const alfa = makeGroup({ id: "a", nombre: "Alfa" });
const beta = makeGroup({ id: "b", nombre: "Beta", totalMiembros: 3 });

afterEach(() => {
	vi.restoreAllMocks();
});

describe("useGroups load", () => {
	it("loads groups on mount and reaches ready", async () => {
		const service = makeService([alfa, beta]);
		const { result } = renderHook(() => useGroups(service));

		expect(result.current.listStatus).toBe("loading");
		await waitFor(() => expect(result.current.listStatus).toBe("ready"));

		expect(result.current.groups).toEqual([alfa, beta]);
		expect(service.list).toHaveBeenCalledTimes(1);
		expect(result.current.listError).toBeNull();
	});

	it("requests the list once under StrictMode", async () => {
		const service = makeService([alfa]);
		renderHook(() => useGroups(service), { wrapper: StrictMode });

		await waitFor(() => expect(service.list).toHaveBeenCalled());
		expect(service.list).toHaveBeenCalledTimes(1);
	});

	it("maps load failures to the error state", async () => {
		const service = makeService();
		service.list.mockRejectedValue(
			new GroupsError(
				"network",
				"No pudimos conectar con el servidor. Revisa tu conexión e inténtalo de nuevo.",
				0,
			),
		);

		const { result } = renderHook(() => useGroups(service));
		await waitFor(() => expect(result.current.listStatus).toBe("error"));

		expect(result.current.listError).toBe(
			"No pudimos conectar con el servidor. Revisa tu conexión e inténtalo de nuevo.",
		);
		expect(result.current.groups).toEqual([]);
	});

	it("lets a retry reach ready after a failure", async () => {
		const service = makeService([alfa]);
		service.list
			.mockRejectedValueOnce(new GroupsError("network", "Sin conexión", 0))
			.mockResolvedValueOnce([alfa]);

		const { result } = renderHook(() => useGroups(service));
		await waitFor(() => expect(result.current.listStatus).toBe("error"));

		await act(async () => {
			await result.current.load();
		});

		expect(result.current.listStatus).toBe("ready");
		expect(result.current.groups).toEqual([alfa]);
	});
});

describe("useGroups createGroup", () => {
	it("refetches the list after creating", async () => {
		const created = makeGroup({
			id: "new",
			nombre: "Nuevo",
			totalMiembros: 1,
			totalProyectos: 0,
		});
		const service = makeService([alfa]);
		service.create.mockResolvedValue(created);
		// Primera carga (montaje) y refetch tras crear.
		service.list
			.mockResolvedValueOnce([alfa])
			.mockResolvedValueOnce([alfa, created]);

		const { result } = renderHook(() => useGroups(service));
		await waitFor(() => expect(result.current.listStatus).toBe("ready"));

		await act(async () => {
			await result.current.createGroup(
				{ nombre: "  Nuevo  ", descripcion: "  Detalles  " },
				["u2"],
			);
		});

		// Los valores se recortan antes de llegar al servicio.
		expect(service.create).toHaveBeenCalledWith({
			nombre: "Nuevo",
			descripcion: "Detalles",
			memberIds: ["u2"],
		});
		// El listado se pide de nuevo para traer contadores reales.
		expect(service.list).toHaveBeenCalledTimes(2);
		expect(result.current.groups).toEqual([alfa, created]);
		expect(result.current.createPending).toBe(false);
		expect(result.current.createError).toBeNull();
	});

	it("surfaces the service error without throwing", async () => {
		const service = makeService([alfa]);
		service.create.mockRejectedValue(
			new GroupsError("missing_name", "El nombre del grupo es obligatorio", 400),
		);

		const { result } = renderHook(() => useGroups(service));
		await waitFor(() => expect(result.current.listStatus).toBe("ready"));

		await act(async () => {
			await result.current.createGroup(
				{ nombre: "Nuevo", descripcion: "" },
				[],
			);
		});

		expect(result.current.createError).toBe(
			"El nombre del grupo es obligatorio",
		);
		expect(result.current.createPending).toBe(false);
		// En fallo no hay refetch: el listado queda como estaba.
		expect(service.list).toHaveBeenCalledTimes(1);
	});

	it("exposes a pending flag while the create request is in flight", async () => {
		const service = makeService([alfa]);
		let resolveCreate!: (value: Group) => void;
		service.create.mockReturnValue(
			new Promise<Group>((resolve) => {
				resolveCreate = resolve;
			}),
		);

		const { result } = renderHook(() => useGroups(service));
		await waitFor(() => expect(result.current.listStatus).toBe("ready"));

		let request: Promise<boolean> | undefined;
		act(() => {
			request = result.current.createGroup({ nombre: "Nuevo", descripcion: "" });
		});
		expect(result.current.createPending).toBe(true);

		await act(async () => {
			resolveCreate(makeGroup({ id: "new", nombre: "Nuevo" }));
			await request;
		});

		expect(result.current.createPending).toBe(false);
	});

	it("clears the creation error on dismiss", async () => {
		const service = makeService([alfa]);
		service.create.mockRejectedValue(
			new GroupsError("unknown", "Algo salió mal", 500),
		);

		const { result } = renderHook(() => useGroups(service));
		await waitFor(() => expect(result.current.listStatus).toBe("ready"));

		await act(async () => {
			await result.current.createGroup({ nombre: "Nuevo", descripcion: "" });
		});
		expect(result.current.createError).toBe("Algo salió mal");

		act(() => result.current.dismissCreateError());
		expect(result.current.createError).toBeNull();
	});
});
