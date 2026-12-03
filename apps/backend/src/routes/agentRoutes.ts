import { Router, Response } from 'express';
import { verificarToken, AuthRequest } from '../middleware/authMiddleware';
import { AgentService } from '../services/agent/AgentService';

const router = Router();
const agentService = new AgentService();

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
 *       400:
 *         description: Falta el campo message o no es string
 *       503:
 *         description: No hay proveedores de IA disponibles
 *       500:
 *         description: Error interno del servidor
 */
router.post('/chat', verificarToken, async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const { message } = req.body;

    if (!message || typeof message !== 'string') {
      res.status(400).json({ error: 'El campo "message" es requerido y debe ser string' });
      return;
    }

    const userId = req.user!.id;
    const result = await agentService.processMessage(userId, message);

    res.json(result);
  } catch (error) {
    console.error('Error en /agent/chat:', error);
    const message = error instanceof Error ? error.message : String(error);
    const stack = error instanceof Error ? error.stack : undefined;

    // Log detallado para debugging
    if (stack) {
      console.error('Stack trace:', stack);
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
});

export default router;
