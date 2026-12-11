/**
 * Servicio API para el agente conversacional de WorkLyst.
 */
import { z } from "zod";
import { api } from "#/lib/api";
import { SESSION_TOKEN_KEY } from "#/lib/auth/token";

// ── Schemas Zod de los eventos SSE del stream (AC HU-03, auditoría) ─────────
// El contrato lo define el backend (POST /api/agent/chat/stream). Toda data
// que entra del stream se valida en el borde; un evento inválido rechaza con
// error en lugar de propagar datos de forma desconocida al componente.

const metaEventSchema = z.object({
	type: z.literal("meta"),
	sessionId: z.string().min(1),
	provider: z.string().min(1),
	model: z.string().optional(),
});

const tokenEventSchema = z.object({
	type: z.literal("token"),
	delta: z.string(),
});

const toolEventSchema = z.object({
	type: z.literal("tool"),
	name: z.string().min(1),
	status: z.enum(["start", "end"]),
	// Optional tool arguments sent by the backend on `status: "start"`.
	args: z.record(z.string(), z.unknown()).optional(),
});

const doneEventSchema = z.object({
	type: z.literal("done"),
	reply: z.string(),
	provider: z.string().min(1),
	model: z.string().optional(),
	toolCallsUsed: z.array(z.string()),
	mode: z.string(),
});

const errorEventSchema = z.object({
	type: z.literal("error"),
	message: z.string(),
});

/** Schema del union de eventos del stream (discrimina por `type`). */
export const agentStreamEventSchema = z.discriminatedUnion("type", [
	metaEventSchema,
	tokenEventSchema,
	toolEventSchema,
	doneEventSchema,
	errorEventSchema,
]);

export type AgentStreamEvent = z.infer<typeof agentStreamEventSchema>;

export interface AgentChatResponse {
	reply: string;
	provider: string;
	toolCallsUsed: string[];
	/** Identificador de la sesión de conversación (siempre presente). */
	sessionId: string;
	/** Modo de la respuesta (HU-05): basic = degradado sin LLM (fallback-db). */
	mode?: "full" | "fastpath" | "basic";
}

export interface AgentMessage {
	id: string;
	role: "user" | "agent";
	content: string;
	timestamp: Date;
	provider?: string;
}

/** Callbacks opcionales que recibe cada evento del stream. */
export interface AgentStreamHandlers {
	onMeta?: (event: Extract<AgentStreamEvent, { type: "meta" }>) => void;
	onToken?: (delta: string) => void;
	onTool?: (
		name: string,
		status: "start" | "end",
		args?: Record<string, unknown>,
	) => void;
	onDone?: (event: Extract<AgentStreamEvent, { type: "done" }>) => void;
}

/** Forma cruda de un mensaje histórico tal como lo devuelve el backend. */
interface AgentSessionMessageRaw {
	id: string;
	role: "user" | "agent";
	content: string;
	timestamp: string;
	provider?: string;
}

/**
 * Error del stream: permite al componente decidir el reintento con /chat.
 * El backend responde JSON (no SSE) cuando falla antes del primer evento.
 */
export class AgentStreamError extends Error {
	readonly status: number;

	constructor(message: string, status: number) {
		super(message);
		this.name = "AgentStreamError";
		this.status = status;
	}
}

/**
 * Headers de una petición al agente con fetch nativo (axios no soporta streaming).
 * Replica la lógica del interceptor de `api`: API Key del entorno + JWT de sesión
 * leído de localStorage (SESSION_TOKEN_KEY, misma clave que usa el interceptor).
 */
function buildAgentHeaders(): Record<string, string> {
	const apiKey = import.meta.env.VITE_API_KEY;
	const headers: Record<string, string> = {
		"Content-Type": "application/json",
		...(typeof apiKey === "string" && apiKey.length > 0
			? { "x-api-key": apiKey }
			: {}),
	};

	const token = globalThis.localStorage?.getItem(SESSION_TOKEN_KEY);
	if (token) {
		headers.Authorization = `Bearer ${token}`;
	}

	return headers;
}

/** URL completa del endpoint de streaming a partir del baseURL de axios. */
function buildStreamUrl(): string {
	const base = (api.defaults.baseURL ?? "").replace(/\/+$/, "");
	return `${base}/api/agent/chat/stream`;
}

/**
 * Lee el body de una respuesta SSE y despacha cada evento `event:`/`data:`.
 * Los bloques van separados por doble salto de línea.
 */
async function consumeSseStream(
	body: ReadableStream<Uint8Array>,
	handlers: AgentStreamHandlers,
): Promise<void> {
	const reader = body.getReader();
	const decoder = new TextDecoder();
	let buffer = "";

	const dispatch = (block: string): void => {
		let data = "";
		for (const line of block.split("\n")) {
			if (line.startsWith("data:")) {
				data += line.slice("data:".length).trim();
			}
		}
		if (!data) return;

		// Validación Zod en el borde (AC HU-03, auditoría): JSON parse + schema.
		// Un bloque JSON malformado se ignora (defensa ante truncados de red);
		// un evento con formato INVÁLIDO rechaza con error para no propagar
		// datos de forma desconocida al componente.
		let raw: unknown;
		try {
			raw = JSON.parse(data);
		} catch {
			return; // Bloque malformado: se ignora (defensa ante truncados de red).
		}

		const parsed = agentStreamEventSchema.safeParse(raw);
		if (!parsed.success) {
			throw new AgentStreamError(
				"El stream envió un evento con formato inválido.",
				200,
			);
		}
		const event = parsed.data;

		switch (event.type) {
			case "meta":
				handlers.onMeta?.(event);
				break;
			case "token":
				handlers.onToken?.(event.delta);
				break;
			case "tool":
				handlers.onTool?.(event.name, event.status, event.args);
				break;
			case "done":
				handlers.onDone?.(event);
				break;
			case "error":
				throw new AgentStreamError(event.message, 200);
		}
	};

	// `completed` distingue el cierre normal (done) de una salida por error
	// (evento error o fallo de red): en ese caso se libera el stream.
	let completed = false;
	try {
		for (;;) {
			const { done, value } = await reader.read();
			if (done) {
				completed = true;
				break;
			}
			// Se normaliza CRLF a LF sobre el buffer completo: el separador de bloques
			// debe reconocerse aunque un "\r" y su "\n" lleguen en chunks distintos.
			buffer = (buffer + decoder.decode(value, { stream: true })).replace(
				/\r\n/g,
				"\n",
			);

			const blocks = buffer.split("\n\n");
			// El último fragmento puede estar incompleto: se conserva para el siguiente chunk.
			buffer = blocks.pop() ?? "";
			for (const block of blocks) {
				if (block.trim().length > 0) dispatch(block);
			}
		}

		// Bloque final sin separador de cierre (decodificador vaciado).
		buffer = (buffer + decoder.decode()).replace(/\r\n/g, "\n");
		if (buffer.trim().length > 0) dispatch(buffer);
		completed = true;
	} finally {
		if (!completed) {
			void reader.cancel().catch(() => {
				// La cancelación es best-effort.
			});
		}
	}
}

export const agentApi = {
	/**
	 * Envía un mensaje al agente y devuelve la respuesta.
	 * Si se pasa sessionId, continúa la conversación; si no, el backend crea una.
	 */
	async sendMessage(
		message: string,
		sessionId?: string,
	): Promise<AgentChatResponse> {
		const response = await api.post<AgentChatResponse>("/api/agent/chat", {
			message,
			...(sessionId ? { sessionId } : {}),
		});
		return response.data;
	},

	/**
	 * Envía un mensaje al agente y consume la respuesta en streaming (SSE) con
	 * fetch + ReadableStream (no axios: no soporta streaming progresivo).
	 *
	 * Se resuelve cuando llega `done`; rechaza (AgentStreamError o error de red)
	 * si el stream falla, para que el llamador decida reintentar con `sendMessage`.
	 */
	async sendMessageStream(
		message: string,
		sessionId: string | undefined,
		handlers: AgentStreamHandlers,
		signal?: AbortSignal,
	): Promise<void> {
		let response: Response;
		try {
			response = await fetch(buildStreamUrl(), {
				method: "POST",
				headers: buildAgentHeaders(),
				body: JSON.stringify({
					message,
					...(sessionId ? { sessionId } : {}),
				}),
				signal,
			});
		} catch (error) {
			// Red caída o petición abortada: error genérico para el reintento con /chat.
			throw error instanceof Error
				? error
				: new Error("Error de red en el stream");
		}

		// Fallo antes del primer evento: el backend responde JSON normal.
		if (!response.ok) {
			let backendMessage = "El agente no está disponible en este momento.";
			try {
				const data = (await response.json()) as { error?: string };
				if (typeof data.error === "string" && data.error.length > 0) {
					backendMessage = data.error;
				}
			} catch {
				// Respuesta sin JSON válido: se usa el mensaje por defecto.
			}
			throw new AgentStreamError(backendMessage, response.status);
		}

		const contentType = response.headers.get("content-type") ?? "";
		if (!contentType.includes("text/event-stream")) {
			throw new AgentStreamError(
				"El servidor no respondió con un stream válido.",
				response.status,
			);
		}

		if (!response.body) {
			throw new AgentStreamError("El stream llegó vacío.", response.status);
		}

		await consumeSseStream(response.body, handlers);
	},

	/**
	 * Descarga el historial persistido de una sesión (solo mensajes visibles
	 * user/agent, en orden cronológico).
	 */
	async listSessionMessages(sessionId: string): Promise<AgentMessage[]> {
		const response = await api.get<AgentSessionMessageRaw[]>(
			`/api/agent/sessions/${sessionId}/messages`,
		);
		return response.data.map((message) => ({
			id: message.id,
			role: message.role,
			content: message.content,
			timestamp: new Date(message.timestamp),
			...(message.provider ? { provider: message.provider } : {}),
		}));
	},
};
