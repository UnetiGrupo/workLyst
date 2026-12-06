import { obtenerProyectosUsuario } from '../../../models/projectModel';
import { buscarUsuarios } from '../../../models/userModel';

// TTL del caché de consultas en ms (configurable vía AGENT_CACHE_TTL_MS).
const DEFAULT_TTL_MS = Number(process.env.AGENT_CACHE_TTL_MS || 10000);

// Entrada de caché: valor + momento de expiración.
interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

// Cargadores inyectables (para tests: permiten contar las queries reales).
export interface ToolCacheDeps {
  loadProjects?: (userId: string) => Promise<any[]>;
  loadUsers?: (query: string) => Promise<any[]>;
}

// Caché en memoria de las consultas de lectura del agente, por usuario y TTL
// (HU-04, spec 002). Evita repetir la misma query a la BD dentro de la misma
// petición (y entre peticiones cercanas en el tiempo) sin ralentizar el agente.
// Una instancia vive dentro de cada ToolExecutor (singleton en AgentService).
export class ToolCache {
  private readonly ttlMs: number;
  private readonly loadProjects: (userId: string) => Promise<any[]>;
  private readonly loadUsers: (query: string) => Promise<any[]>;

  // Proyectos por userId.
  private projects = new Map<string, CacheEntry<any[]>>();
  // Usuarios por clave "userId:query" (el userId acota la invalidación).
  private users = new Map<string, CacheEntry<any[]>>();

  constructor(deps?: ToolCacheDeps, ttlMs?: number) {
    this.ttlMs = ttlMs ?? DEFAULT_TTL_MS;
    this.loadProjects = deps?.loadProjects ?? obtenerProyectosUsuario;
    this.loadUsers = deps?.loadUsers ?? (async (query: string) => await buscarUsuarios({ nombre: query }));
  }

  // Proyectos del usuario (owner o miembro), cacheados por TTL.
  async getProjects(userId: string): Promise<any[]> {
    const cached = this.projects.get(userId);
    if (cached && cached.expiresAt > Date.now()) {
      // Copia superficial: los consumidores no deben mutar la lista cacheada.
      return [...cached.value];
    }

    const value = await this.loadProjects(userId);
    this.projects.set(userId, { value, expiresAt: Date.now() + this.ttlMs });
    return [...value];
  }

  // Búsqueda de usuarios por nombre, cacheada por TTL. La clave incluye el
  // userId para que `invalidate(userId)` pueda borrar sus entradas.
  async getUsers(query: string, userId?: string): Promise<any[]> {
    const key = this.userKey(query, userId);
    const cached = this.users.get(key);
    if (cached && cached.expiresAt > Date.now()) {
      return [...cached.value];
    }

    const value = await this.loadUsers(query);
    this.users.set(key, { value, expiresAt: Date.now() + this.ttlMs });
    return [...value];
  }

  // Borra el caché del usuario. Se llama tras cualquier escritura que afecte
  // a los datos cacheados (crear/actualizar proyecto, agregar miembro, etc.).
  invalidate(userId: string): void {
    this.projects.delete(userId);
    const prefix = `${userId}:`;
    for (const key of this.users.keys()) {
      if (key.startsWith(prefix)) {
        this.users.delete(key);
      }
    }
  }

  private userKey(query: string, userId?: string): string {
    const normalized = query.trim().toLowerCase();
    return userId ? `${userId}:${normalized}` : `__global__:${normalized}`;
  }
}
