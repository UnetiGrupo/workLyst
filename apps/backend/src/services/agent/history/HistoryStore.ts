// Persistencia del historial de conversación del agente (HU-02, spec 002).
//
// Reglas de diseño:
// - Toda lectura filtra por user_id (defensa en profundidad) aunque la ruta
//   ya haya validado el ownership.
// - El historial que se reenvía al LLM contiene SOLO roles user/assistant:
//   nunca se reproducen tool calls ni tool results de requests anteriores,
//   porque los IDs de tool call son incompatibles entre proveedores.
// - Las marcas de tiempo se escriben explícitamente en ISO para que el
//   ordenamiento funcione igual en Postgres y en SQLite (TEXT ordenable).

import { consulta, ejecutar, obtener } from '../../../config/db';
import { randomUUID } from 'crypto';
import type { ToolCall } from '../providers/types';

// Error semántico: el sessionId no existe o no pertenece al usuario (responde 404).
export class SessionNotFoundError extends Error {
  constructor() {
    super('Sesión no encontrada');
    this.name = 'SessionNotFoundError';
  }
}

// Sesión persistida de conversación con el agente.
export interface AgentSession {
  id: string;
  userId: string;
  summary: string | null;
  createdAt: string;
  updatedAt: string;
}

// Mensaje persistido en agent_messages (formato completo de la tabla).
export interface AgentStoredMessage {
  id: string;
  sessionId: string;
  role: 'user' | 'assistant' | 'tool' | 'system';
  content: string | null;
  toolCalls: ToolCall[] | null;
  toolCallId: string | null;
  name: string | null;
  createdAt: string;
}

// Entrada para insertar un mensaje en una sesión.
export interface AppendMessageInput {
  role: 'user' | 'assistant' | 'tool' | 'system';
  content: string | null;
  toolCalls?: ToolCall[];
  toolCallId?: string;
  name?: string;
}

// Mensaje de historial en el formato que consume el LLM: solo texto plano
// de user/assistant, sin tool calls ni tool results.
export interface HistoryMessage {
  role: 'user' | 'assistant';
  content: string;
}

// Filas crudas que devuelven los drivers (Postgres devuelve Date, SQLite strings).
interface SessionRow {
  id: string;
  user_id: string;
  summary: string | null;
  created_at: string | Date;
  updated_at: string | Date;
}

interface MessageRow {
  id: string;
  session_id: string;
  role: string;
  content: string | null;
  tool_calls: string | null;
  tool_call_id: string | null;
  name: string | null;
  created_at: string | Date;
}

// Marca de tiempo ISO con precisión de microsegundos: si dos mensajes se escriben
// en el mismo milisegundo siguen siendo ordenables lexicográficamente (SQLite)
// y Postgres conserva el orden real (precisión de microsegundos).
function nowIso(): string {
    const t = performance.timeOrigin + performance.now();
    const base = new Date(Math.floor(t)).toISOString(); // ...T12:34:56.789Z
    const micro = String(Math.floor((t % 1) * 1000)).padStart(3, '0');
    return base.replace(/(\.\d{3})Z$/, `$1${micro}Z`);
}

const toIso = (value: string | Date): string =>
  value instanceof Date ? value.toISOString() : new Date(value).toISOString();

// Normaliza el rol leído de la BD al union type del dominio.
function mapRole(role: string): AgentStoredMessage['role'] {
  return role === 'assistant' || role === 'tool' || role === 'system' ? role : 'user';
}

function mapSession(row: SessionRow): AgentSession {
  return {
    id: row.id,
    userId: row.user_id,
    summary: row.summary ?? null,
    createdAt: toIso(row.created_at),
    updatedAt: toIso(row.updated_at),
  };
}

function mapMessage(row: MessageRow): AgentStoredMessage {
  let toolCalls: ToolCall[] | null = null;
  if (row.tool_calls) {
    try {
      toolCalls = JSON.parse(row.tool_calls) as ToolCall[];
    } catch {
      toolCalls = null;
    }
  }
  return {
    id: row.id,
    sessionId: row.session_id,
    role: mapRole(row.role),
    content: row.content,
    toolCalls,
    toolCallId: row.tool_call_id,
    name: row.name,
    createdAt: toIso(row.created_at),
  };
}

// Crea una sesión nueva para el usuario y devuelve su identificador.
export async function createSession(userId: string): Promise<string> {
  const id = randomUUID();
  const now = nowIso();
  await ejecutar(
    `INSERT INTO agent_sessions (id, user_id, created_at, updated_at)
     VALUES ($1, $2, $3, $4)`,
    [id, userId, now, now]
  );
  return id;
}

// Devuelve la sesión solo si pertenece al usuario; si no, null (semántica 404).
export async function getSession(userId: string, sessionId: string): Promise<AgentSession | null> {
  const row = await obtener(
    `SELECT id, user_id, summary, created_at, updated_at
     FROM agent_sessions
     WHERE id = $1 AND user_id = $2`,
    [sessionId, userId]
  );
  return row ? mapSession(row as SessionRow) : null;
}

// Inserta un mensaje en la sesión y mantiene al día su updated_at
// (la limpieza por antigüedad de 30 días se basa en ese campo).
export async function appendMessage(sessionId: string, message: AppendMessageInput): Promise<void> {
  const id = randomUUID();
  const now = nowIso();
  await ejecutar(
    `INSERT INTO agent_messages (id, session_id, role, content, tool_calls, tool_call_id, name, created_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [
      id,
      sessionId,
      message.role,
      message.content,
      message.toolCalls ? JSON.stringify(message.toolCalls) : null,
      message.toolCallId ?? null,
      message.name ?? null,
      now,
    ]
  );
  await ejecutar(`UPDATE agent_sessions SET updated_at = $1 WHERE id = $2`, [now, sessionId]);
}

// Últimos `window` mensajes user/assistant de la sesión, en orden cronológico ASC.
// Nunca devuelve roles tool/system: los tool calls no se reproducen entre requests.
// Si se pasa userId, además verifica que la sesión le pertenezca (defensa en profundidad).
export async function getHistory(
  sessionId: string,
  window: number,
  userId?: string
): Promise<HistoryMessage[]> {
  const limit = Math.max(0, Math.floor(window));
  if (limit === 0) return [];

  const sql = `
    SELECT m.id, m.role, m.content, m.created_at
    FROM agent_messages m
    ${userId ? 'INNER JOIN agent_sessions s ON s.id = m.session_id' : ''}
    WHERE m.session_id = $1 AND m.role IN ('user', 'assistant')
    ${userId ? 'AND s.user_id = $2' : ''}
    ORDER BY m.created_at ASC
  `;
  const rows = await consulta(sql, userId ? [sessionId, userId] : [sessionId]);
  const recent = (rows as MessageRow[]).slice(-limit);
  return recent
    .filter((row) => row.role === 'user' || row.role === 'assistant')
    .map((row) => ({
      role: row.role as HistoryMessage['role'],
      content: row.content ?? '',
    }));
}

// Devuelve los mensajes visibles (user/assistant) de una sesión validando
// ownership por user_id. Es la fuente del endpoint GET /sessions/:id/messages.
export async function getSessionMessages(
  userId: string,
  sessionId: string
): Promise<AgentStoredMessage[]> {
  const rows = await consulta(
    `SELECT m.id, m.session_id, m.role, m.content, m.tool_calls, m.tool_call_id, m.name, m.created_at
     FROM agent_messages m
     INNER JOIN agent_sessions s ON s.id = m.session_id
     WHERE s.user_id = $1 AND m.session_id = $2 AND m.role IN ('user', 'assistant')
     ORDER BY m.created_at ASC`,
    [userId, sessionId]
  );
  return (rows as MessageRow[]).map(mapMessage);
}

// Elimina sesiones (y sus mensajes) sin actividad en los últimos maxAgeDays días.
// Los mensajes se borran explícitamente primero porque SQLite no siempre
// aplica el ON DELETE CASCADE (requiere PRAGMA foreign_keys = ON).
export async function cleanupOldSessions(maxAgeDays: number): Promise<void> {
  const cutoff = new Date(Date.now() - maxAgeDays * 24 * 60 * 60 * 1000).toISOString();
  await ejecutar(
    `DELETE FROM agent_messages
     WHERE session_id IN (SELECT id FROM agent_sessions WHERE updated_at < $1)`,
    [cutoff]
  );
  await ejecutar(`DELETE FROM agent_sessions WHERE updated_at < $1`, [cutoff]);
}

// Cuenta todos los mensajes de la sesión. AgentService solo persiste
// user/assistant, así que en la práctica equivale al historial visible.
// pg devuelve COUNT(*) como string y sqlite3 como number: se normaliza.
export async function getMessageCount(sessionId: string): Promise<number> {
  const row = await obtener(
    `SELECT COUNT(*) AS total FROM agent_messages WHERE session_id = $1`,
    [sessionId]
  );
  const total = (row as { total?: unknown } | undefined)?.total;
  return Number(total ?? 0);
}

// Guarda el resumen de la sesión generado por el LLM (flag AGENT_HISTORY_SUMMARY).
export async function updateSessionSummary(sessionId: string, summary: string): Promise<void> {
  await ejecutar(`UPDATE agent_sessions SET summary = $1 WHERE id = $2`, [summary, sessionId]);
}
