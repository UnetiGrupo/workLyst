// Utilidades de navegación: coincidencia de rutas sin dependencias externas.

/**
 * Devuelve el id del proyecto cuando el pathname es un detalle de proyecto
 * ("/projects/:id" o subrutas suyas), o null en cualquier otro caso
 * (incluido el listado "/projects").
 */
export function matchProjectDetail(pathname: string): string | null {
	const segments = pathname.split("/").filter((segment) => segment !== "");
	const [collection, id] = segments;
	if (collection === "projects" && id !== undefined) {
		return id;
	}
	return null;
}
