// SessionManager (refactor de auditoría, spec 002): toda la lógica de sesión
// de conversación separada del orquestador AgentService:
// - Resolución de sesión (validación de ownership, creación si no viene id).
// - Carga del historial reciente (solo texto user/assistant).
// - Construcción de los mensajes iniciales del loop (system prompt con el
//   nombre del usuario + resumen opcional + historial + mensaje actual).
// - Persistencia del intercambio y regeneración opcional del resumen de sesión
//   (flag AGENT_HISTORY_SUMMARY).

import { Message } from '../providers/types';
import { SYSTEM_PROMPT } from '../prompts/system';
import { buscarUsuarioPorId } from '../../../models/userModel';
import {
  appendMessage,
  createSession,
  getHistory,
  getMessageCount,
  getSession,
  updateSessionSummary,
  SessionNotFoundError,
} from '../history/HistoryStore';

// Mensajes de historial reenviados al LLM (configurable vía AGENT_HISTORY_WINDOW)
const HISTORY_WINDOW = Number(process.env.AGENT_HISTORY_WINDOW || 10);

// Ventana de mensajes usada para generar el resumen de la sesión
const SUMMARY_WINDOW = 10;

// Cada cuántos mensajes se regenera el resumen de la sesión
const SUMMARY_EVERY_N_MESSAGES = 10;

// Sesión resuelta: identificador (creado o reutilizado) y resumen previo.
export interface ResolvedSession {
  sessionId: string;
  summary: string | null;
}

// Dependencias inyectables (tests). chatForSummary permite simular la llamada
// de resumen sin LLM real.
export interface SessionManagerDeps {
  // Devuelve el texto del resumen (o null si el LLM no respondió).
  chatForSummary?: (messages: Message[]) => Promise<string | null>;
  historyWindow?: number;
}

// Gestiona sesión, historial, resumen y construcción de mensajes iniciales.
export class SessionManager {
  private readonly chatForSummary?: (messages: Message[]) => Promise<string | null>;
  private readonly historyWindow: number;

  constructor(deps?: SessionManagerDeps) {
    this.chatForSummary = deps?.chatForSummary;
    this.historyWindow = deps?.historyWindow ?? HISTORY_WINDOW;
  }

  // Resuelve la sesión: sessionId ajeno o inexistente lanza
  // SessionNotFoundError (la ruta responde 404); sin sessionId crea una nueva.
  async resolve(userId: string, sessionId?: string): Promise<ResolvedSession> {
    if (sessionId) {
      const session = await getSession(userId, sessionId);
      if (!session) throw new SessionNotFoundError();
      return { sessionId, summary: session.summary };
    }
    return { sessionId: await createSession(userId), summary: null };
  }

  // Carga el historial reciente (solo texto user/assistant, nunca tool calls).
  // Un fallo al cargar el historial no rompe la respuesta: se continúa sin memoria.
  async loadHistory(sessionId: string, userId: string): Promise<Message[]> {
    try {
      return await getHistory(sessionId, this.historyWindow, userId);
    } catch (error) {
      console.error('Error cargando el historial del agente:', error);
      return [];
    }
  }

  // Construye la lista de mensajes inicial del loop: system prompt con el
  // nombre del usuario, resumen de sesión opcional, historial y el mensaje
  // actual. Compartido por processMessage y streamProcessMessage (AC HU-01).
  async buildInitialMessages(
    userId: string,
    message: string,
    history: Message[],
    sessionSummary: string | null
  ): Promise<Message[]> {
    // Obtener info del usuario para personalizar el system prompt
    let userName = 'Usuario';
    try {
      const user = await buscarUsuarioPorId(userId);
      if (user?.usuario) {
        userName = user.usuario;
      }
    } catch {
      // Continuar con el nombre por defecto si falla
    }

    // System prompt dinámico con nombre del usuario
    const dynamicSystemPrompt = `${SYSTEM_PROMPT}\n\nEl usuario actual se llama "${userName}". Puedes referirte a él por su nombre cuando sea apropiado.`;

    // Se construye con push para que los literales de rol se tipen como el
    // union de Message (un array literal con spread condicional infiere role:
    // string y no asigna a Message).
    const messages: Message[] = [{ role: 'system', content: dynamicSystemPrompt }];
    // Resumen de conversaciones anteriores (opcional): va tras el system prompt
    // principal y antes del historial para anclar el contexto de la sesión.
    if (sessionSummary) {
      messages.push({
        role: 'system',
        content: `Resumen de conversaciones anteriores: ${sessionSummary}`,
      });
    }
    messages.push(...history, { role: 'user', content: message });
    return messages;
  }

  // Persiste el intercambio (mensaje del usuario + respuesta final) y, si el
  // flag AGENT_HISTORY_SUMMARY está activo y toca, regenera el resumen de
  // sesión. Compartido entre processMessage y streamProcessMessage.
  async persistExchange(sessionId: string, message: string, reply: string): Promise<void> {
    try {
      await appendMessage(sessionId, { role: 'user', content: message });
      await appendMessage(sessionId, { role: 'assistant', content: reply });
    } catch (error) {
      // Un fallo de persistencia no invalida la respuesta ya obtenida.
      console.error('Error persistiendo el historial del agente:', error);
    }

    if (process.env.AGENT_HISTORY_SUMMARY === 'true') {
      try {
        const count = await getMessageCount(sessionId);
        if (count > 0 && count % SUMMARY_EVERY_N_MESSAGES === 0) {
          await this.maybeUpdateSessionSummary(sessionId, count);
        }
      } catch (error) {
        // Un fallo del resumen nunca rompe la respuesta del agente.
        console.error('Error actualizando el resumen de la sesión:', error);
      }
    }
  }

  // Genera y guarda el resumen de la sesión con el LLM (flag
  // AGENT_HISTORY_SUMMARY). Usa los últimos SUMMARY_WINDOW mensajes y no
  // consume iteraciones del loop principal.
  private async maybeUpdateSessionSummary(sessionId: string, messageCount: number): Promise<void> {
    if (!this.chatForSummary) return;

    const recent = await getHistory(sessionId, SUMMARY_WINDOW);
    if (recent.length === 0) return;

    const transcript = recent
      .map((message) => `${message.role === 'user' ? 'Usuario' : 'Asistente'}: ${message.content}`)
      .join('\n');

    const messages: Message[] = [
      {
        role: 'system',
        content: 'Eres un asistente que resume conversaciones de trabajo. Escribe en español.',
      },
      {
        role: 'user',
        content:
          'Resume esta conversación en 2-3 oraciones, capturando los puntos clave sin perder contexto importante.\n\n' +
          `Conversación:\n${transcript}`,
      },
    ];

    // Sin tools: la llamada de resumen no puede ejecutar acciones
    const summary = (await this.chatForSummary(messages))?.trim();
    if (!summary) return;

    await updateSessionSummary(sessionId, summary);
    console.log(`Resumen de sesión ${sessionId} actualizado (${messageCount} mensajes)`);
  }
}
