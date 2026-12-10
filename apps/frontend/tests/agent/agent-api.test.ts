import { afterEach, describe, expect, it, vi } from "vitest";
import { ReadableStream } from "node:stream/web";
import { TextEncoder } from "node:util";

import { api } from "#/lib/api";
import { agentApi, AgentStreamError } from "#/lib/agent/agent-api";
import { SESSION_TOKEN_KEY } from "#/lib/auth/token";

// Adaptador real; se espía la instancia axios (sin red real).

describe("agentApi.sendMessageStream", () => {
	afterEach(() => {
		vi.restoreAllMocks();
		vi.unstubAllGlobals();
		globalThis.localStorage?.removeItem(SESSION_TOKEN_KEY);
	});

	/** Respuesta SSE simulada sin depender de la API fetch real. */
	function makeSseResponse(blocks: string[]): Response {
		const encoder = new TextEncoder();
		let index = 0;
		const body = new ReadableStream<Uint8Array>({
			pull(controller) {
				if (index < blocks.length) {
					controller.enqueue(encoder.encode(blocks[index]));
					index += 1;
				} else {
					controller.close();
				}
			},
		});
		return {
			ok: true,
			status: 200,
			headers: {
				get: (name: string) => (name === "content-type" ? "text/event-stream; charset=utf-8" : null),
			},
			body,
		} as unknown as Response;
	}

	it("despacha meta, token, tool y done en orden con fetch + ReadableStream", async () => {
		const fetchMock = vi.fn().mockResolvedValue(
			makeSseResponse([
				'event: meta\ndata: {"type":"meta","sessionId":"s9","provider":"google"}\n\n',
				'event: token\ndata: {"type":"token","delta":"Hola"}\n\n',
				'event: token\ndata: {"type":"token","delta":" mundo"}\n\n',
				'event: tool\ndata: {"type":"tool","name":"list_projects","status":"start"}\n\n',
				'event: tool\ndata: {"type":"tool","name":"list_projects","status":"end"}\n\n',
				'event: done\ndata: {"type":"done","reply":"Hola mundo","provider":"google","toolCallsUsed":[],"mode":"full"}\n\n',
			]),
		);
		vi.stubGlobal("fetch", fetchMock);
		globalThis.localStorage?.setItem(SESSION_TOKEN_KEY, "jwt-token");

		const events: string[] = [];
		await agentApi.sendMessageStream("hola", "s1", {
			onMeta: (meta) => events.push(`meta:${meta.sessionId}`),
			onToken: (delta) => events.push(`token:${delta}`),
			onTool: (name, status) => events.push(`tool:${name}:${status}`),
			onDone: (done) => events.push(`done:${done.reply}`),
		});

		expect(events).toEqual([
			"meta:s9",
			"token:Hola",
			"token: mundo",
			"tool:list_projects:start",
			"tool:list_projects:end",
			"done:Hola mundo",
		]);

		// La petición usa el endpoint de streaming con los mismos headers de auth.
		const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
		expect(url).toContain("/api/agent/chat/stream");
		expect(init.headers).toMatchObject({
			"Content-Type": "application/json",
			Authorization: "Bearer jwt-token",
		});
		expect(JSON.parse(init.body as string)).toEqual({ message: "hola", sessionId: "s1" });
	});

	it("rechaza con AgentStreamError cuando el backend responde error JSON (sin SSE)", async () => {
		const fetchMock = vi.fn().mockResolvedValue({
			ok: false,
			status: 503,
			json: async () => ({ error: "No hay proveedores de IA disponibles en este momento" }),
		} as unknown as Response);
		vi.stubGlobal("fetch", fetchMock);

		await expect(agentApi.sendMessageStream("hola", undefined, {})).rejects.toMatchObject({
			name: "AgentStreamError",
			status: 503,
			message: "No hay proveedores de IA disponibles en este momento",
		});
	});

	it("rechaza cuando el stream emite un evento error", async () => {
		const fetchMock = vi.fn().mockResolvedValue(
			makeSseResponse([
				'event: meta\ndata: {"type":"meta","sessionId":"s1","provider":"google"}\n\n',
				'event: error\ndata: {"type":"error","message":"fallo a mitad del stream"}\n\n',
			]),
		);
		vi.stubGlobal("fetch", fetchMock);

		await expect(agentApi.sendMessageStream("hola", undefined, {})).rejects.toBeInstanceOf(
			AgentStreamError,
		);
	});

	it("rechaza con AgentStreamError cuando un evento no cumple el schema Zod (AC auditoría)", async () => {
		// token sin `delta`: falla la validación del borde → rechaza con error
		// en lugar de propagar un evento desconocido al componente.
		const fetchMock = vi.fn().mockResolvedValue(
			makeSseResponse(['event: token\ndata: {"type":"token"}\n\n']),
		);
		vi.stubGlobal("fetch", fetchMock);

		await expect(agentApi.sendMessageStream("hola", undefined, {})).rejects.toMatchObject({
			name: "AgentStreamError",
			status: 200,
			message: "El stream envió un evento con formato inválido.",
		});
	});
});

describe("agentApi.sendMessage", () => {
	afterEach(() => {
		vi.restoreAllMocks();
	});

	it("envía solo el mensaje cuando no hay sessionId", async () => {
		const post = vi.spyOn(api, "post").mockResolvedValue({
			data: {
				reply: "Aquí tienes",
				provider: "google",
				toolCallsUsed: [],
				sessionId: "s1",
			},
		});

		const response = await agentApi.sendMessage("hola");

		expect(post).toHaveBeenCalledWith("/api/agent/chat", { message: "hola" });
		expect(response.sessionId).toBe("s1");
	});

	it("incluye el sessionId en el body para continuar la conversación", async () => {
		const post = vi.spyOn(api, "post").mockResolvedValue({
			data: {
				reply: "Listo",
				provider: "google",
				toolCallsUsed: ["update_project"],
				sessionId: "s1",
			},
		});

		const response = await agentApi.sendMessage("sí, aplícala", "s1");

		expect(post).toHaveBeenCalledWith("/api/agent/chat", {
			message: "sí, aplícala",
			sessionId: "s1",
		});
		expect(response.sessionId).toBe("s1");
		expect(response.toolCallsUsed).toEqual(["update_project"]);
	});
});

describe("agentApi.listSessionMessages", () => {
	afterEach(() => {
		vi.restoreAllMocks();
	});

	it("descarga el historial y convierte los timestamps a Date", async () => {
		const get = vi.spyOn(api, "get").mockResolvedValue({
			data: [
				{
					id: "m1",
					role: "user",
					content: "mejora la descripción",
					timestamp: "2026-12-05T10:00:00.000Z",
				},
				{
					id: "m2",
					role: "agent",
					content: "Propuesta: ...",
					timestamp: "2026-12-05T10:00:01.000Z",
					provider: "google",
				},
			],
		});

		const messages = await agentApi.listSessionMessages("s1");

		expect(get).toHaveBeenCalledWith("/api/agent/sessions/s1/messages");
		expect(messages).toHaveLength(2);
		expect(messages[0].role).toBe("user");
		expect(messages[0].timestamp).toBeInstanceOf(Date);
		expect(messages[1].role).toBe("agent");
		expect(messages[1].provider).toBe("google");
	});
});
