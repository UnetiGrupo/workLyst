import { obtenerProyectosUsuario } from '../../../models/projectModel';
import { obtenerGruposUsuario, obtenerMiembrosGrupo } from '../../../models/groupModel';
import { buscarUsuarios } from '../../../models/userModel';

// TTL del caché de consultas en ms (configurable vía AGENT_CACHE_TTL_MS).
const DEFAULT_TTL_MS = Number(process.env.AGENT_CACHE_TTL_MS || 10000);

// TTL del caché de respuestas del agente en ms (configurable vía
// AGENT_RESPONSE_CACHE_TTL_MS). Evita repetir la llamada completa al LLM
// cuando el usuario envía un mensaje esencialmente igual al anterior.
const DEFAULT_RESPONSE_TTL_MS = Number(process.env.AGENT_RESPONSE_CACHE_TTL_MS || 60000);

// Máximo de entradas de respuesta cacheadas por usuario (LRU simple).
const MAX_RESPONSE_ENTRIES_PER_USER = 100;

// Entrada de caché: valor + momento de expiración.
interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

// Entrada del caché de respuestas: respuesta completa, tool calls usadas para
// producirla, momento de guardado y dueño (para invalidación por usuario).
export interface ResponseCacheEntry {
  response: string;
  toolCallsUsed: string[];
  timestamp: number;
  userId: string;
}

// Cargadores inyectables (para tests: permiten contar las queries reales).
export interface ToolCacheDeps {
  loadProjects?: (userId: string) => Promise<any[]>;
  loadUsers?: (query: string) => Promise<any[]>;
  loadGroups?: (userId: string) => Promise<any[]>;
  loadGroupMembers?: (groupId: string) => Promise<any[]>;
}

// Caché en memoria de las consultas de lectura del agente, por usuario y TTL
// (HU-04, spec 002). Evita repetir la misma query a la BD dentro de la misma
// petición (y entre peticiones cercanas en el tiempo) sin ralentizar el agente.
// Una instancia vive dentro de cada ToolExecutor (singleton en AgentService).
export class ToolCache {
  private readonly ttlMs: number;
  private readonly responseTtlMs: number;
  private readonly loadProjects: (userId: string) => Promise<any[]>;
  private readonly loadUsers: (query: string) => Promise<any[]>;
  private readonly loadGroups: (userId: string) => Promise<any[]>;
  private readonly loadGroupMembers: (groupId: string) => Promise<any[]>;

  // Proyectos por userId.
  private projects = new Map<string, CacheEntry<any[]>>();
  // Usuarios por clave "userId:query" (el userId acota la invalidación).
  private users = new Map<string, CacheEntry<any[]>>();
  // Grupos por userId.
  private groups = new Map<string, CacheEntry<any[]>>();
  // Miembros de grupo por groupId.
  private groupMembers = new Map<string, CacheEntry<any[]>>();
  // Respuestas del agente por userId; dentro de cada usuario, la clave es el
  // hash del mensaje normalizado. Map conserva orden de inserción, lo que
  // permite un LRU simple (re-insertar en acceso mueve al final).
  private responses = new Map<string, Map<string, ResponseCacheEntry>>();

  constructor(deps?: ToolCacheDeps, ttlMs?: number, responseTtlMs?: number) {
    this.ttlMs = ttlMs ?? DEFAULT_TTL_MS;
    this.responseTtlMs = responseTtlMs ?? DEFAULT_RESPONSE_TTL_MS;
    this.loadProjects = deps?.loadProjects ?? obtenerProyectosUsuario;
    this.loadUsers = deps?.loadUsers ?? (async (query: string) => await buscarUsuarios({ nombre: query }));
    this.loadGroups = deps?.loadGroups ?? obtenerGruposUsuario;
    this.loadGroupMembers = deps?.loadGroupMembers ?? obtenerMiembrosGrupo;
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

  // Grupos del usuario (owner o miembro), cacheados por TTL.
  async getGroups(userId: string): Promise<any[]> {
    const cached = this.groups.get(userId);
    if (cached && cached.expiresAt > Date.now()) {
      return [...cached.value];
    }

    const value = await this.loadGroups(userId);
    this.groups.set(userId, { value, expiresAt: Date.now() + this.ttlMs });
    return [...value];
  }

  // Miembros de un grupo, cacheados por TTL.
  async getGroupMembers(groupId: string): Promise<any[]> {
    const cached = this.groupMembers.get(groupId);
    if (cached && cached.expiresAt > Date.now()) {
      return [...cached.value];
    }

    const value = await this.loadGroupMembers(groupId);
    this.groupMembers.set(groupId, { value, expiresAt: Date.now() + this.ttlMs });
    return [...value];
  }

  // Devuelve la respuesta cacheada del agente para un mensaje (casi) igual, o
  // null si no existe, expiró o el mensaje difiere. Solo debe usarse para
  // peticiones de modo "full" (no fast-path ni basic).
  getCachedResponse(userId: string, message: string): string | null {
    this.cleanupExpired();

    const userEntries = this.responses.get(userId);
    if (!userEntries || userEntries.size === 0) {
      return null;
    }

    const hash = this.messageHash(userId, message);
    const entry = userEntries.get(hash);
    if (!entry) {
      return null;
    }

    if (Date.now() - entry.timestamp >= this.responseTtlMs) {
      // Expirada: se elimina para no acumular basura hasta el próximo cleanup.
      userEntries.delete(hash);
      if (userEntries.size === 0) {
        this.responses.delete(userId);
      }
      return null;
    }

    // LRU simple: re-insertar la clave la mueve al final del Map (más reciente).
    userEntries.delete(hash);
    userEntries.set(hash, entry);
    return entry.response;
  }

  // Guarda una respuesta del agente para el mensaje dado. Se llama al terminar
  // una petición "full" exitosa, con la respuesta completa y las tool calls que
  // se usaron (útil para diagnóstico / métricas).
  setCachedResponse(userId: string, message: string, response: string, toolCallsUsed: string[]): void {
    let userEntries = this.responses.get(userId);
    if (!userEntries) {
      userEntries = new Map<string, ResponseCacheEntry>();
      this.responses.set(userId, userEntries);
    }

    const hash = this.messageHash(userId, message);
    // Re-insertar para que en acceso/escritura la entrada pase al final (LRU).
    userEntries.delete(hash);
    userEntries.set(hash, {
      // Copia defensiva: no compartimos las listas del llamador.
      response: String(response),
      toolCallsUsed: [...toolCallsUsed],
      timestamp: Date.now(),
      userId,
    });

    // Límite de entradas por usuario: se descartan las más antiguas primero.
    while (userEntries.size > MAX_RESPONSE_ENTRIES_PER_USER) {
      const oldestKey = userEntries.keys().next().value;
      if (oldestKey === undefined) {
        break;
      }
      userEntries.delete(oldestKey);
    }
  }

  // Borra todas las respuestas cacheadas de un usuario. Se llama cuando el
  // usuario crea/actualiza proyectos o tareas: las respuestas anteriores
  // (con listas de proyectos/tareas) pueden quedar desactualizadas.
  invalidateUserCache(userId: string): void {
    this.responses.delete(userId);
  }

  // Borra el caché del usuario. Se llama tras cualquier escritura que afecte
  // a los datos cacheados (crear/actualizar proyecto, agregar miembro, etc.).
  invalidate(userId: string): void {
    this.projects.delete(userId);
    this.groups.delete(userId);
    // Los miembros de grupo se invalidan en bloque: al cambiar la composición
    // de un grupo, todos los cachés de miembros pueden estar obsoletos.
    this.groupMembers.clear();
    const prefix = `${userId}:`;
    for (const key of this.users.keys()) {
      if (key.startsWith(prefix)) {
        this.users.delete(key);
      }
    }
    // Las respuestas cacheadas también pueden mencionar proyectos/tareas que
    // acaban de cambiar, así que se invalidan junto con el resto.
    this.invalidateUserCache(userId);
  }

  // Limpieza de entradas expiradas. Se ejecuta antes de cada
  // getCachedResponse: elimina las entradas con más de responseTtlMs y refuerza
  // el límite por usuario (LRU) si llegó a crecer sin consultas.
  private cleanupExpired(): void {
    const now = Date.now();
    for (const [userId, userEntries] of this.responses) {
      for (const [hash, entry] of userEntries) {
        if (now - entry.timestamp >= this.responseTtlMs) {
          userEntries.delete(hash);
        }
      }

      while (userEntries.size > MAX_RESPONSE_ENTRIES_PER_USER) {
        const oldestKey = userEntries.keys().next().value;
        if (oldestKey === undefined) {
          break;
        }
        userEntries.delete(oldestKey);
      }

      if (userEntries.size === 0) {
        this.responses.delete(userId);
      }
    }
  }

  // Normaliza el mensaje: minúsculas, sin acentos, sin puntuación y con
  // espacios colapsados. Dos mensajes que difieran solo en mayúsculas,
  // acentos, signos o espacios extra comparten la misma entrada de caché.
  private normalizeMessage(message: string): string {
    return message
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '') // quita acentos/diacríticos
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, '') // quita puntuación
      .replace(/\s+/g, ' ')
      .trim();
  }

  // Hash simple (djb2) del mensaje normalizado + userId. Suficiente para un
  // caché en memoria: el userId evita colisiones entre usuarios distintos.
  private messageHash(userId: string, message: string): string {
    const input = `${userId}:${this.normalizeMessage(message)}`;
    let hash = 5381;
    for (let i = 0; i < input.length; i++) {
      // hash * 33 + charCode, en aritmética de 32 bits.
      hash = ((hash << 5) + hash + input.charCodeAt(i)) | 0;
    }
    // Sin signo para un string estable y legible.
    return (hash >>> 0).toString(16);
  }

  private userKey(query: string, userId?: string): string {
    const normalized = query.trim().toLowerCase();
    return userId ? `${userId}:${normalized}` : `__global__:${normalized}`;
  }
}
