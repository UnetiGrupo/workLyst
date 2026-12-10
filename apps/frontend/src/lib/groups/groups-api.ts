/** Contrato del servicio de grupos y adaptador axios. */
import { z } from "zod";
import { api } from "#/lib/api";
import {
	BackendCreatedGroupSchema,
	type BackendGroup,
	BackendGroupDetailSchema,
	BackendGroupSchema,
	type Group,
	type GroupDetail,
	GroupsError,
	mapBackendGroup,
	mapBackendGroupDetail,
} from "#/lib/groups/types";

/** Operaciones de grupos que consumen la vista y el hook. */
export interface GroupsService {
	list(): Promise<Group[]>;
	getDetail(groupId: string): Promise<GroupDetail>;
	create(input: CreateGroupInput): Promise<Group>;
}

/** Entrada del servicio para crear un grupo. */
export interface CreateGroupInput {
	nombre: string;
	descripcion: string;
	memberIds?: string[];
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
const MISSING_NAME_MESSAGE = "El nombre del grupo es obligatorio";
const NOT_FOUND_MESSAGE = "Grupo no encontrado";
const SESSION_MESSAGE = "Tu sesión no es válida. Inicia sesión de nuevo.";

/** Traduce cualquier error del cliente a `GroupsError` normalizado. */
export function toGroupsError(error: unknown): GroupsError {
	if (error instanceof GroupsError) {
		return error;
	}

	const candidate = error as ErrorLike;

	// Error de red: petición sin respuesta del servidor (tiene `request`).
	if (
		candidate?.response === undefined &&
		(candidate.isAxiosError === true || candidate.request !== undefined)
	) {
		return new GroupsError("network", NETWORK_MESSAGE, 0);
	}

	if (candidate?.response === undefined) {
		return new GroupsError("unknown", UNKNOWN_MESSAGE, 0);
	}

	const status = candidate.response.status ?? 0;
	const backendMessage = getBackendMessage(candidate.response.data);

	if (status === 400) {
		return new GroupsError(
			"missing_name",
			backendMessage ?? MISSING_NAME_MESSAGE,
			400,
		);
	}

	if (status === 404) {
		return new GroupsError(
			"not_found",
			backendMessage ?? NOT_FOUND_MESSAGE,
			404,
		);
	}

	if (status === 401) {
		return new GroupsError("session", backendMessage ?? SESSION_MESSAGE, 401);
	}

	if (status === 403) {
		// El detalle técnico de la API Key nunca se expone al usuario.
		return new GroupsError("forbidden", UNKNOWN_MESSAGE, 403);
	}

	return new GroupsError("unknown", UNKNOWN_MESSAGE, status);
}

/** Adaptador axios contra el contrato REST de grupos. */
export const groupsApi: GroupsService = {
	async list(): Promise<Group[]> {
		try {
			// El backend devuelve el array directo, sin envoltura.
			const response = await api.get<unknown>("/api/groups");
			const parsed = z.array(BackendGroupSchema).parse(response.data);
			return parsed.map(mapBackendGroup);
		} catch (error) {
			throw toGroupsError(error);
		}
	},

	async getDetail(groupId: string): Promise<GroupDetail> {
		try {
			// El backend devuelve el grupo extendido con `miembros`.
			const response = await api.get<unknown>(`/api/groups/${groupId}`);
			const parsed = BackendGroupDetailSchema.parse(response.data);
			return mapBackendGroupDetail(parsed);
		} catch (error) {
			throw toGroupsError(error);
		}
	},

	async create(input: CreateGroupInput): Promise<Group> {
		try {
			const response = await api.post<{
				mensaje: string;
				grupo: unknown;
			}>("/api/groups", {
				nombre: input.nombre,
				descripcion: input.descripcion,
				miembros: input.memberIds,
			});
			const parsed = BackendCreatedGroupSchema.parse(response.data.grupo);
			// La creación no trae contadores: quedan en 0 hasta el próximo listado.
			const created: BackendGroup = {
				...parsed,
				total_miembros: 0,
				total_proyectos: 0,
			};
			return mapBackendGroup(created);
		} catch (error) {
			throw toGroupsError(error);
		}
	},
};

/** Servicio de grupos contra el backend real. */
export const groupsService: GroupsService = groupsApi;
