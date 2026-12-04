import { describe, expect, it } from "vitest";
import {
	canSubmitProjectForm,
	initialProjectFormValues,
} from "#/lib/projects/project-form";
import type { Project } from "#/lib/projects/types";

// Predicado compartido del formulario y precarga de valores.

function makeProject(overrides: Partial<Project> = {}): Project {
	return {
		id: "p1",
		nombre: "Proyecto base",
		descripcion: "Descripción base",
		estado: "active",
		creadorId: "user-123",
		creadorNombre: "Ada Lovelace",
		creadoEn: "2026-06-01",
		actualizadoEn: "2026-06-01",
		...overrides,
	};
}

describe("canSubmitProjectForm", () => {
	it("is false for an empty name", () => {
		expect(canSubmitProjectForm("")).toBe(false);
	});

	it("is false for a whitespace-only name", () => {
		expect(canSubmitProjectForm("   ")).toBe(false);
	});

	it("is true for a valid name", () => {
		expect(canSubmitProjectForm("Proyecto")).toBe(true);
	});

	it("is true when the name has content after trimming", () => {
		expect(canSubmitProjectForm("  Proyecto  ")).toBe(true);
	});
});

describe("initialProjectFormValues", () => {
	it("returns an empty form for creation", () => {
		expect(initialProjectFormValues()).toEqual({
			nombre: "",
			descripcion: "",
		});
	});

	it("preloads the project fields for editing", () => {
		const project = makeProject({
			nombre: "Rediseño",
			descripcion: "Nueva marca",
		});
		expect(initialProjectFormValues(project)).toEqual({
			nombre: "Rediseño",
			descripcion: "Nueva marca",
		});
	});

	it("maps a null description to an empty string", () => {
		const project = makeProject({ descripcion: null });
		expect(initialProjectFormValues(project)).toEqual({
			nombre: "Proyecto base",
			descripcion: "",
		});
	});
});
