import { api } from '#/lib/api';

export interface User {
  id: string;
  nombre: string;
  email: string;
}

export async function searchUsers(query: string | undefined | null): Promise<User[]> {
  try {
    if (!query || !query.trim()) {
      return [];
    }
    const params = new URLSearchParams();
    params.append('nombre', query.trim());
    const response = await api.get<User[]>(`/api/users?${params.toString()}`);
    return response.data;
  } catch (error) {
    console.error('Error searching users:', error);
    return [];
  }
}

export async function getUserById(id: string): Promise<User | null> {
  try {
    const response = await api.get<User>(`/api/users/${id}`);
    return response.data;
  } catch (error) {
    console.error('Error getting user by ID:', error);
    return null;
  }
}
