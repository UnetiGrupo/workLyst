import type { Project, ProjectFormValues } from "#/lib/projects/types";

// Predicado compartido (botón/envío) y precarga del formulario del proyecto.

/** El formulario es enviable cuando el nombre tiene contenido tras recortar. */
export function canSubmitProjectForm(nombre: string): boolean {
	return nombre.trim().length > 0;
}

/** Valores iniciales: crear vacío; editar, precargado del proyecto. */
export function initialProjectFormValues(project?: Project): ProjectFormValues {
	if (project) {
		return {
			nombre: project.nombre,
			descripcion: project.descripcion ?? "",
		};
	}
	return { nombre: "", descripcion: "" };
}
