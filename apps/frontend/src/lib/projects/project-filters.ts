import type { Project, ProjectFilters } from "#/lib/projects/types";

// Lógica pura del espacio de trabajo: día local y filtrado por búsqueda y
// estado. Sin React y sin IO.

/** Día local de `now` en formato `YYYY-MM-DD`. */
export function todayString(now: Date): string {
	const year = now.getFullYear();
	const month = String(now.getMonth() + 1).padStart(2, "0");
	const day = String(now.getDate()).padStart(2, "0");
	return `${year}-${month}-${day}`;
}

/** Filtrado acumulativo: búsqueda por nombre + refinamiento por estado. */
export function filterProjects(
	projects: Project[],
	filters: ProjectFilters,
): Project[] {
	const term = filters.search.trim().toLowerCase();
	return projects
		.filter((project) => {
			if (term && !project.nombre.toLowerCase().includes(term)) {
				return false;
			}
			if (filters.status !== "todos" && project.estado !== filters.status) {
				return false;
			}
			return true;
		})
		.sort((a, b) => {
			// Ordenar por fecha de creación DESC (más recientes primero)
			return new Date(b.creadoEn).getTime() - new Date(a.creadoEn).getTime();
		});
}
