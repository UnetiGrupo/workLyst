/** Contrato del servicio de proyectos y adaptador axios. */
import { z } from "zod";
import { api } from "#/lib/api";
import {
	type BackendProject,
	BackendProjectSchema,
	type CreateProjectInput,
	type EditProjectInput,
	type Project,
	ProjectsError,
} from "#/lib/projects/types";
import { getUserById } from "#/lib/user-api";

/** Tipo re-exportado para consumidores del contrato. */
export type { BackendProject } from "#/lib/projects/types";

/** Operaciones de proyectos que consumen la vista y el hook. */
export interface ProjectsService {
	list(): Promise<Project[]>;
	create(input: CreateProjectInput): Promise<Project>;
	update(id: string, values: EditProjectInput): Promise<void>;
	finish(id: string): Promise<void>;
	remove(id: string): Promise<void>;
}

/** Normaliza el progreso: el listado lo anida en `progreso`; la forma plana del
 * detalle queda como fallback. Sin ninguna de las dos, `undefined`. */
function toUiProgress(project: BackendProject): Project["progreso"] {
	if (project.progreso) {
		return {
			completadas: project.progreso.completadas,
			total: project.progreso.total,
		};
	}
	if (
		project.totalTareas !== undefined &&
		project.tareasCompletadas !== undefined
	) {
		return {
			completadas: project.tareasCompletadas,
			total: project.totalTareas,
		};
	}
	return undefined;
}

/** Traduce el contrato al modelo de UI. */
export function toUiProject(project: BackendProject): Project {
	return {
		id: project.id,
		nombre: project.nombre,
		descripcion: project.descripcion,
		estado: project.estado,
		creadorId: project.creadorId,
		creadorNombre: "", // Se llenará después buscando por ID
		creadoEn: project.creadoEn,
		actualizadoEn: project.actualizadoEn,
		miembros: project.miembros,
		progreso: toUiProgress(project),
	};
}

/** Forma mínima de un AxiosError que nos interesa aquí. */
interface ErrorLike {
	isAxiosError?: boolean;
	response?: { status?: number; data?: { mensaje?: unknown } };
	request?: unknown;
}

function getBackendMessage(data: unknown): string | null {
	if (typeof data !== "object" || data === null) {
		return null;
	}
	const { mensaje } = data as { mensaje?: unknown };
	return typeof mensaje === "string" && mensaje.length > 0 ? mensaje : null;
}

const NETWORK_MESSAGE =
	"No pudimos conectar con el servidor. Revisa tu conexión e inténtalo de nuevo.";
const UNKNOWN_MESSAGE = "Algo salió mal. Inténtalo de nuevo más tarde.";
const MISSING_NAME_MESSAGE = "El nombre del proyecto es obligatorio";
const NOT_FOUND_MESSAGE = "Proyecto no encontrado";
const SESSION_MESSAGE = "Tu sesión no es válida. Inicia sesión de nuevo.";

/** Traduce cualquier error del cliente a `ProjectsError` normalizado. */
export function toProjectsError(error: unknown): ProjectsError {
	if (error instanceof ProjectsError) {
		return error;
	}

	const candidate = error as ErrorLike;

	// Error de red: petición sin respuesta del servidor (tiene `request`).
	if (
		candidate?.response === undefined &&
		(candidate.isAxiosError === true || candidate.request !== undefined)
	) {
		return new ProjectsError("network", NETWORK_MESSAGE, 0);
	}

	if (candidate?.response === undefined) {
		return new ProjectsError("unknown", UNKNOWN_MESSAGE, 0);
	}

	const status = candidate.response.status ?? 0;
	const backendMessage = getBackendMessage(candidate.response.data);

	if (status === 400) {
		return new ProjectsError(
			"missing_name",
			backendMessage ?? MISSING_NAME_MESSAGE,
			400,
		);
	}

	if (status === 404) {
		return new ProjectsError(
			"not_found",
			backendMessage ?? NOT_FOUND_MESSAGE,
			404,
		);
	}

	if (status === 401) {
		return new ProjectsError("session", backendMessage ?? SESSION_MESSAGE, 401);
	}

	if (status === 403) {
		// El detalle técnico de la API Key nunca se expone al usuario.
		return new ProjectsError("api_key", UNKNOWN_MESSAGE, 403);
	}

	return new ProjectsError("unknown", UNKNOWN_MESSAGE, status);
}

/** Adaptador axios contra el contrato REST de proyectos. */
export const projectsApi: ProjectsService = {
	async list(): Promise<Project[]> {
		try {
			// El backend devuelve el array directo, sin envoltura.
			const response = await api.get<unknown>("/api/projects");
			const parsed = z.array(BackendProjectSchema).parse(response.data);
			const projects = parsed.map(toUiProject);

			// Buscar nombres de creadores que falten
			const projectsWithNames = await Promise.all(
				projects.map(async (project) => {
					if (!project.creadorNombre && project.creadorId) {
						const user = await getUserById(project.creadorId);
						return {
							...project,
							creadorNombre: user?.nombre || project.creadorId,
						};
					}
					return project;
				}),
			);

			return projectsWithNames;
		} catch (error) {
			throw toProjectsError(error);
		}
	},

	async create(input: CreateProjectInput): Promise<Project> {
		try {
			const response = await api.post<{
				mensaje: string;
				proyecto: unknown;
			}>("/api/projects", {
				nombre: input.nombre,
				descripcion: input.descripcion,
				miembros: input.memberIds,
				grupoId: input.grupoId,
			});
			return toUiProject(BackendProjectSchema.parse(response.data.proyecto));
		} catch (error) {
			throw toProjectsError(error);
		}
	},

	async update(id: string, values: EditProjectInput): Promise<void> {
		try {
			await api.put<{ mensaje: string }>(`/api/projects/${id}`, {
				nombre: values.nombre,
				descripcion: values.descripcion,
			});
		} catch (error) {
			throw toProjectsError(error);
		}
	},

	async finish(id: string): Promise<void> {
		try {
			await api.patch<{ mensaje: string }>(`/api/projects/${id}/finish`);
		} catch (error) {
			throw toProjectsError(error);
		}
	},

	async remove(id: string): Promise<void> {
		try {
			await api.delete<{ mensaje: string }>(`/api/projects/${id}`);
		} catch (error) {
			throw toProjectsError(error);
		}
	},
};

/** Servicio de proyectos contra el backend real. */
export const projectsService: ProjectsService = projectsApi;
