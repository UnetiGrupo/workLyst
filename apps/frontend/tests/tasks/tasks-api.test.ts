import { afterEach, describe, expect, it, vi } from "vitest";

import { api } from "#/lib/api";
import { tasksService } from "#/lib/tasks/api";

describe("tasksService.updateTask", () => {
	afterEach(() => {
		vi.restoreAllMocks();
	});

	it("sends editable task fields and maps the updated backend task", async () => {
		const put = vi.spyOn(api, "put").mockResolvedValue({
			data: {
				mensaje: "Tarea actualizada",
				tarea: {
					id: "t1",
					proyecto_id: "p1",
					titulo: "Preparar entrega",
					descripcion: "Descripción completa",
					estado: "Completada",
					id_estado: 3,
					color_estado: "#22C55E",
					asignado_a: "u1",
					asignado_a_nombre: "Ada Lovelace",
					fecha_limite: "2026-07-01",
					creado_en: "2026-06-01",
				},
			},
		});

		const task = await tasksService.updateTask("t1", {
			title: "Preparar entrega",
			description: "Descripción completa",
			statusKey: "completed",
			assignedTo: "u1",
			dueDate: "2026-07-01",
		});

		expect(put).toHaveBeenCalledWith("/api/tasks/t1", {
			titulo: "Preparar entrega",
			descripcion: "Descripción completa",
			estado: "Completada",
			asignado_a: "u1",
			fecha_limite: "2026-07-01",
		});
		expect(task).toMatchObject({
			id: "t1",
			title: "Preparar entrega",
			description: "Descripción completa",
			statusKey: "completed",
			assignedTo: "u1",
			assignedToName: "Ada Lovelace",
			dueDate: "2026-07-01",
		});
	});
});
