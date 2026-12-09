import { describe, expect, it } from "vitest";
import { filterProjects, todayString } from "#/lib/projects/project-filters";
import type { Project, ProjectFilters } from "#/lib/projects/types";

// Fechas a día local y filtrado combinado (búsqueda + estado).

const NO_FILTERS: ProjectFilters = {
	search: "",
	status: "todos",
};

function makeProject(overrides: Partial<Project> = {}): Project {
	return {
		id: "p1",
		nombre: "Proyecto base",
		descripcion: "",
		estado: "active",
		creadorId: "user-123",
		creadorNombre: "Ada Lovelace",
		creadoEn: "2026-06-01",
		actualizadoEn: "2026-06-01",
		...overrides,
	};
}

describe("todayString", () => {
	it("formats a local date as YYYY-MM-DD", () => {
		expect(todayString(new Date(2026, 5, 5))).toBe("2026-06-05");
	});

	it("pads single-digit month and day", () => {
		expect(todayString(new Date(2026, 0, 1))).toBe("2026-01-01");
	});

	it("uses the local day, not UTC", () => {
		// 23:30 local del 14: en UTC ya sería el 15 en zonas negativas.
		expect(todayString(new Date(2026, 5, 14, 23, 30))).toBe("2026-06-14");
	});
});

describe("filterProjects", () => {
	it("returns every project when there is no filter", () => {
		const projects = [makeProject({ id: "a" }), makeProject({ id: "b" })];
		expect(filterProjects(projects, NO_FILTERS)).toHaveLength(2);
	});

	describe("search", () => {
		it("matches case-insensitively on the name", () => {
			const projects = [
				makeProject({ id: "a", nombre: "Alpha App" }),
				makeProject({ id: "b", nombre: "Beta Tool" }),
			];
			expect(
				filterProjects(projects, { ...NO_FILTERS, search: "ALPHA" }),
			).toEqual([projects[0]]);
		});

		it("trims the search term before matching", () => {
			const projects = [makeProject({ id: "a", nombre: "Alpha App" })];
			expect(
				filterProjects(projects, { ...NO_FILTERS, search: "  alpha  " }),
			).toHaveLength(1);
		});

		it("does not filter when the term is only spaces", () => {
			const projects = [makeProject({ id: "a" }), makeProject({ id: "b" })];
			expect(
				filterProjects(projects, { ...NO_FILTERS, search: "   " }),
			).toHaveLength(2);
		});

		it("returns an empty list when nothing matches", () => {
			const projects = [makeProject({ id: "a", nombre: "Alpha" })];
			expect(
				filterProjects(projects, { ...NO_FILTERS, search: "zzz" }),
			).toEqual([]);
		});
	});

	describe("status", () => {
		it("todos returns the whole list", () => {
			const projects = [
				makeProject({ id: "a", estado: "active" }),
				makeProject({ id: "b", estado: "finished" }),
			];
			expect(
				filterProjects(projects, { ...NO_FILTERS, status: "todos" }),
			).toHaveLength(2);
		});

		it("keeps only active projects when filtering by active", () => {
			const projects = [
				makeProject({ id: "a", estado: "active" }),
				makeProject({ id: "b", estado: "finished" }),
			];
			expect(
				filterProjects(projects, { ...NO_FILTERS, status: "active" }),
			).toEqual([projects[0]]);
		});

		it("keeps only finished projects when filtering by finished", () => {
			const projects = [
				makeProject({ id: "a", estado: "active" }),
				makeProject({ id: "b", estado: "finished" }),
			];
			expect(
				filterProjects(projects, { ...NO_FILTERS, status: "finished" }),
			).toEqual([projects[1]]);
		});
	});

	describe("combination", () => {
		const projects = [
			makeProject({
				id: "match",
				nombre: "Alpha Web",
				estado: "active",
			}),
			makeProject({
				id: "wrong-search",
				nombre: "Beta Web",
				estado: "active",
			}),
			makeProject({
				id: "wrong-status",
				nombre: "Alpha Web",
				estado: "finished",
			}),
		];

		it("shows only projects satisfying search and status at once", () => {
			expect(
				filterProjects(projects, { search: "alpha", status: "active" }),
			).toEqual([projects[0]]);
		});

		it("returns an empty list when the combination leaves nothing", () => {
			expect(
				filterProjects(projects, { search: "beta", status: "finished" }),
			).toEqual([]);
		});

		it("keeps the status when the search is cleared", () => {
			const result = filterProjects(projects, { search: "", status: "active" });
			expect(result.map((project) => project.id)).toEqual([
				"match",
				"wrong-search",
			]);
		});
	});

	describe("ordering", () => {
		it("sorts projects by creadoEn DESC (most recent first)", () => {
			const projects = [
				makeProject({ id: "oldest", creadoEn: "2026-01-01" }),
				makeProject({ id: "newest", creadoEn: "2026-12-01" }),
				makeProject({ id: "middle", creadoEn: "2026-06-15" }),
			];
			const result = filterProjects(projects, NO_FILTERS);
			expect(result.map((p) => p.id)).toEqual(["newest", "middle", "oldest"]);
		});

		it("maintains order even when filters are applied", () => {
			const projects = [
				makeProject({
					id: "a",
					nombre: "Alpha",
					creadoEn: "2026-01-01",
					estado: "active",
				}),
				makeProject({
					id: "b",
					nombre: "Beta",
					creadoEn: "2026-12-01",
					estado: "active",
				}),
				makeProject({
					id: "c",
					nombre: "Gamma",
					creadoEn: "2026-06-15",
					estado: "finished",
				}),
			];
			const result = filterProjects(projects, { ...NO_FILTERS, status: "active" });
			expect(result.map((p) => p.id)).toEqual(["b", "a"]);
		});

		it("handles projects with the same creation date", () => {
			const projects = [
				makeProject({ id: "a", creadoEn: "2026-06-01T10:00:00Z" }),
				makeProject({ id: "b", creadoEn: "2026-06-01T10:00:00Z" }),
			];
			const result = filterProjects(projects, NO_FILTERS);
			expect(result).toHaveLength(2);
		});
	});
});
