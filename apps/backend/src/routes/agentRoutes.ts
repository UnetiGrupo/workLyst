import { Router, Response } from 'express';
import { randomUUID } from 'crypto';
import { verificarToken, AuthRequest } from '../middleware/authMiddleware';
import { AgentService, AgentServiceDeps, AgentStreamEvent } from '../services/agent/AgentService';
import { AgentLogger } from '../services/agent/logging/AgentLogger';
import {
  getSession,
  getSessionMessages,
  SessionNotFoundError,
} from '../services/agent/history/HistoryStore';

/**
 * Crea el router del agente con dependencias inyectables (tests/evals).
 * El default export usa el AgentService con dependencias reales.
 */
export function createAgentRouter(deps?: AgentServiceDeps): Router {
  const router = Router();
  const agentService = new AgentService(deps);
  // AC HU-01 (auditoría): TODO request de agente deja log en logs/agent.jsonl,
  // incluidos los errores de validación (400) y sesión inválida (404) que
  // ocurren ANTES de llegar al AgentService (que no llegan a loguearse allí).
  const routeLogger = new AgentLogger();

  // Log de error de ruta (AC HU-01): mode 'error' con los campos disponibles
  // (requestId generado al recibir el request, userId hasheado, latencia).
  function logRouteError(req: AuthRequest, requestId: string, startedAt: number, error: unknown): void {
    routeLogger.log({
      timestamp: new Date().toISOString(),
      requestId,
      userIdHash: AgentLogger.hashUserId(req.user?.id ?? ''),
      provider: 'none',
      iterations: 0,
      toolCalls: [],
      latencyMs: Date.now() - startedAt,
      mode: 'error',
      error: error instanceof Error ? error.message : String(error),
    });
  }

  // Log de error de stream (primer evento fue error o el stream terminó vacío).
  function logStreamError(req: AuthRequest, requestId: string, startedAt: number, detail: string): void {
    routeLogger.log({
      timestamp: new Date().toISOString(),
      requestId,
      userIdHash: AgentLogger.hashUserId(req.user?.id ?? ''),
      provider: 'none',
      iterations: 0,
      toolCalls: [],
      latencyMs: Date.now() - startedAt,
      mode: 'error',
      error: detail,
    });
  }

  /**
   * @swagger
   * /api/agent/chat:
   *   post:
   *     summary: Enviar un mensaje al agente conversacional de WorkLyst
   *     tags: [Agente]
   *     security:
   *       - apiKeyAuth: []
   *         bearerAuth: []
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             required:
   *               - message
   *             properties:
   *               message:
   *                 type: string
   *               sessionId:
   *                 type: string
   *                 description: Identificador de sesión opcional para continuar una conversación
   *     responses:
   *       200:
   *         description: Respuesta del agente
   *         content:
   *           application/json:
   *             schema:
   *               type: object
   *               properties:
   *                 reply:
   *                   type: string
   *                 provider:
   *                   type: string
   *                 toolCallsUsed:
   *                   type: array
   *                   items:
   *                     type: string
   *                 sessionId:
   *                   type: string
   *       400:
   *         description: Falta el campo message o no es string
   *       404:
   *         description: La sesión indicada no existe o no pertenece al usuario
   *       503:
   *         description: No hay proveedores de IA disponibles
   *       500:
   *         description: Error interno del servidor
   */
  router.post('/chat', verificarToken, async (req: AuthRequest, res: Response): Promise<void> => {
    // AC HU-01 (auditoría): requestId al recibir el request y log para TODOS
    // los errores de la ruta, incluso los previos a AgentService.
    const requestId = randomUUID();
    const startedAt = Date.now();

    try {
      const { message, sessionId } = req.body;

      if (!message || typeof message !== 'string') {
        const error = new Error('El campo "message" es requerido y debe ser string');
        logRouteError(req, requestId, startedAt, error);
        res.status(400).json({ error: error.message });
        return;
      }

      // sessionId es opcional; si viene debe ser string
      if (sessionId !== undefined && typeof sessionId !== 'string') {
        const error = new Error('El campo "sessionId" debe ser string');
        logRouteError(req, requestId, startedAt, error);
        res.status(400).json({ error: error.message });
        return;
      }

      const userId = req.user!.id;
      const result = await agentService.processMessage(userId, message, sessionId);

      res.json(result);
    } catch (error) {
      console.error('Error en /agent/chat:', error);
      logRouteError(req, requestId, startedAt, error);
      respondAgentError(res, error);
    }
  });

  /**
   * @swagger
   * /api/agent/chat/stream:
   *   post:
   *     summary: Enviar un mensaje al agente y recibir la respuesta en streaming (SSE)
   *     tags: [Agente]
   *     security:
   *       - apiKeyAuth: []
   *         bearerAuth: []
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             required:
   *               - message
   *             properties:
   *               message:
   *                 type: string
   *               sessionId:
   *                 type: string
   *     responses:
   *       200:
   *         description: Stream de eventos Server-Sent Events (meta, token, tool, done, error)
   *         content:
   *           text/event-stream:
   *             schema:
   *               type: string
   *       400:
   *         description: Falta el campo message o no es string
   *       404:
   *         description: La sesión indicada no existe o no pertenece al usuario
   *       503:
   *         description: No hay proveedores de IA disponibles (fallo antes del primer evento)
   *       500:
   *         description: Error interno del servidor (fallo antes del primer evento)
   */
  router.post(
    '/chat/stream',
    verificarToken,
    async (req: AuthRequest, res: Response): Promise<void> => {
      // AC HU-01 (auditoría): requestId al recibir el request y log para TODOS
      // los errores de la ruta, incluso los previos al primer evento SSE.
      const requestId = randomUUID();
      const startedAt = Date.now();

      const { message, sessionId } = req.body;

      if (!message || typeof message !== 'string') {
        const error = new Error('El campo "message" es requerido y debe ser string');
        logRouteError(req, requestId, startedAt, error);
        res.status(400).json({ error: error.message });
        return;
      }
      // sessionId es opcional; si viene debe ser string
      if (sessionId !== undefined && typeof sessionId !== 'string') {
        const error = new Error('El campo "sessionId" debe ser string');
        logRouteError(req, requestId, startedAt, error);
        res.status(400).json({ error: error.message });
        return;
      }

      const userId = req.user!.id;

      // Cancelación en caso de desconexión del cliente (se conecta más abajo,
      // cuando el iterador del stream ya existe).
      const clientAbort = new AbortController();

      // Escribe un evento SSE con el formato estándar:
      //   event: <tipo>\n
      //   data: <JSON del evento>\n\n
      const writeEvent = (event: AgentStreamEvent): void => {
        res.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
      };

      try {
        // Si el cliente cierra la conexión a mitad del stream, se aborta el loop
        // del agente y se finaliza el generador (ejecuta sus finally: limpia el
        // deadline). res 'close' también se emite al terminar normalmente: el
        // guard de writableEnded evita abortar en ese caso.
        let streamIterator: AsyncGenerator<AgentStreamEvent> | undefined;

        res.on('close', () => {
          if (!res.writableEnded) {
            clientAbort.abort();
            void streamIterator?.return(undefined);
          }
        });

        const stream = agentService.streamProcessMessage(userId, message, sessionId, {
          signal: clientAbort.signal,
        });
        streamIterator = stream[Symbol.asyncIterator]();
        const iterator = streamIterator;

        // El primer evento decide el formato de la respuesta: si el stream falla
        // antes de producir eventos (proveedores caídos, sesión ajena) se responde
        // JSON normal (503/404/500) para que el frontend pueda reintentar con /chat.
        const first = await iterator.next();
        if (first.done) {
          logStreamError(req, requestId, startedAt, 'el stream terminó sin emitir eventos');
          res.status(503).json({ error: 'No hay proveedores de IA disponibles en este momento' });
          return;
        }
        if (first.value.type === 'error') {
          logStreamError(
            req,
            requestId,
            startedAt,
            first.value.message
          );
          res.status(503).json({ error: first.value.message });
          return;
        }

        res.status(200);
        res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
        res.setHeader('Cache-Control', 'no-cache');
        res.setHeader('Connection', 'keep-alive');
        // Evita el buffering de proxies (nginx) para que los tokens lleguen al instante.
        res.setHeader('X-Accel-Buffering', 'no');
        res.flushHeaders();

        writeEvent(first.value);
        for (;;) {
          // Cliente desconectado a mitad del stream: no se escribe nada más.
          if (res.writableEnded) break;
          const next = await iterator.next();
          if (next.done) break;
          writeEvent(next.value);
          // done y error son eventos terminales del stream del agente.
          if (next.value.type === 'done' || next.value.type === 'error') break;
        }
        res.end();
      } catch (error) {
        console.error('Error en /agent/chat/stream:', error);
        logRouteError(req, requestId, startedAt, error);
        if (res.headersSent) {
          // El stream ya empezó (SSE enviado): solo se corta la conexión.
          res.end();
          return;
        }
        // Fallo antes del primer evento: misma respuesta JSON que /chat.
        respondAgentError(res, error);
      }
    }
  );

  /**
   * @swagger
   * /api/agent/health:
   *   get:
   *     summary: Health check del agente (proveedores, cuota y último error)
   *     tags: [Agente]
   *     security:
   *       - apiKeyAuth: []
   *         bearerAuth: []
   *     responses:
   *       200:
   *         description: Estado del agente (no ejecuta peticiones reales al LLM)
   *         content:
   *           application/json:
   *             schema:
   *               type: object
   *               properties:
   *                 status:
   *                   type: string
   *                 timestamp:
   *                   type: string
   *                   format: date-time
   *                 providers:
   *                   type: object
   *                   properties:
   *                     available:
   *                       type: array
   *                       items:
   *                         type: string
   *                     inCooldown:
   *                       type: array
   *                       items:
   *                         type: string
   *                     total:
   *                       type: integer
   *                 quota:
   *                   type: object
   *                   properties:
   *                     used:
   *                       type: integer
   *                     limit:
   *                       type: integer
   *                     remaining:
   *                       type: integer
   *                     globalUsed:
   *                       type: integer
   *                     globalLimit:
   *                       type: integer
   *                     globalRemaining:
   *                       type: integer
   *                 lastError:
   *                   type: object
   *                   nullable: true
   *                   properties:
   *                     message:
   *                       type: string
   *                     timestamp:
   *                       type: string
   *                       format: date-time
   *       500:
   *         description: Error interno del servidor
   */
  // Agent health check: provider availability, quota state and last logged
  // error. Read-only diagnostics; it never calls the LLM nor modifies data.
  router.get('/health', verificarToken, async (req: AuthRequest, res: Response): Promise<void> => {
    try {
      const userId = req.user!.id;
      const health = await agentService.getHealthStatus(userId);

      res.json({
        status: 'ok',
        timestamp: new Date().toISOString(),
        ...health,
      });
    } catch (error) {
      console.error('Error en /agent/health:', error);
      res.status(500).json({
        status: 'error',
        message: error instanceof Error ? error.message : 'Health check failed',
      });
    }
  });

  /**
   * @swagger
   * /api/agent/sessions/{sessionId}/messages:
   *   get:
   *     summary: Historial de mensajes visibles de una sesión del agente
   *     tags: [Agente]
   *     security:
   *       - apiKeyAuth: []
   *         bearerAuth: []
   *     parameters:
   *       - in: path
   *         name: sessionId
   *         required: true
   *         schema:
   *           type: string
   *         description: Identificador de la sesión
   *     responses:
   *       200:
   *         description: Mensajes de la sesión en orden cronológico
   *         content:
   *           application/json:
   *             schema:
   *               type: array
   *               items:
   *                 type: object
   *                 properties:
   *                   id:
   *                     type: string
   *                   role:
   *                     type: string
   *                     enum: [user, agent]
   *                   content:
   *                     type: string
   *                   timestamp:
   *                     type: string
   *                     format: date-time
   *       404:
   *         description: La sesión no existe o no pertenece al usuario
   *       500:
   *         description: Error interno del servidor
   */
  router.get(
    '/sessions/:sessionId/messages',
    verificarToken,
    async (req: AuthRequest, res: Response): Promise<void> => {
      try {
        const { sessionId } = req.params;

        // El param de ruta puede llegar como string | string[] según la librería
        // de tipos: solo se acepta un string simple.
        if (typeof sessionId !== 'string' || sessionId.length === 0) {
          res.status(400).json({ error: 'El parámetro sessionId es requerido' });
          return;
        }

        const userId = req.user!.id;

        // Validación de ownership: sessionId ajeno responde 404 aunque el JWT sea válido
        const session = await getSession(userId, sessionId);
        if (!session) {
          res.status(404).json({ error: 'Sesión no encontrada' });
          return;
        }

        const stored = await getSessionMessages(userId, sessionId);
        res.json(
          stored.map((message) => ({
            id: message.id,
            role: message.role === 'user' ? 'user' : 'agent',
            content: message.content ?? '',
            timestamp: message.createdAt,
          }))
        );
      } catch (error) {
        console.error('Error en /agent/sessions/:sessionId/messages:', error);
        res.status(500).json({ error: 'Error interno del servidor' });
      }
    }
  );

  return router;
}

// Traduce un error del servicio a la respuesta JSON apropiada. Compartida por
// /chat y /chat/stream (fallo antes del primer evento SSE). Mantiene el
// comportamiento previo de /chat sin cambios.
function respondAgentError(res: Response, error: unknown): void {
  const message = error instanceof Error ? error.message : String(error);

  // sessionId ajeno o inexistente: 404 aunque el JWT sea válido
  if (error instanceof SessionNotFoundError) {
    res.status(404).json({ error: 'Sesión no encontrada' });
    return;
  }

  if (
    message === 'No hay proveedores de IA configurados' ||
    message === 'No hay proveedores de IA disponibles en este momento' ||
    message === 'Todos los proveedores de IA fallaron' ||
    message === 'No se pudo obtener respuesta del agente'
  ) {
    res.status(503).json({ error: 'No hay proveedores de IA disponibles en este momento' });
    return;
  }

  res.status(500).json({ error: 'Error interno del servidor', details: message });
}

export default createAgentRouter();
