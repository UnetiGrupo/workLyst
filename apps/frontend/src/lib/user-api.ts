import { api } from "#/lib/api";

export interface User {
	id: string;
	nombre: string;
	email: string;
}

export async function searchUsers(
	query: string | undefined | null,
): Promise<User[]> {
	try {
		if (!query || !query.trim()) {
			return [];
		}
		const params = new URLSearchParams();
		params.append("nombre", query.trim());
		const response = await api.get<
			Array<{ id: string; usuario: string; email: string }>
		>(`/api/users?${params.toString()}`);
		// Mapear `usuario` del backend a `nombre` de la UI
		return response.data.map((u) => ({
			id: u.id,
			nombre: u.usuario,
			email: u.email,
		}));
	} catch (error) {
		console.error("Error searching users:", error);
		return [];
	}
}

export async function getUserById(id: string): Promise<User | null> {
	try {
		const response = await api.get<{
			id: string;
			usuario: string;
			email: string;
		}>(`/api/users/${id}`);
		// Mapear `usuario` del backend a `nombre` de la UI
		return {
			id: response.data.id,
			nombre: response.data.usuario,
			email: response.data.email,
		};
	} catch (error) {
		console.error("Error getting user by ID:", error);
		return null;
	}
}
