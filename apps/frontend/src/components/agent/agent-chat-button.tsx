import { Bot, Loader2, MessageCircle, Send, User, X } from "lucide-react";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { type AgentMessage, agentApi } from "#/lib/agent/agent-api";

/** Etiqueta visible (español) mientras se ejecuta una tool del agente. */
function getToolLabel(name: string): string {
	switch (name) {
		case "list_projects":
			return "Consultando tus proyectos...";
		case "list_tasks":
			return "Consultando tus tareas...";
		case "create_project":
			return "Creando el proyecto...";
		case "create_task":
			return "Creando la tarea...";
		case "update_project":
			return "Actualizando el proyecto...";
		case "update_task":
			return "Actualizando la tarea...";
		case "add_project_member":
			return "Agregando miembro...";
		case "resolve_user_name":
			return "Buscando al usuario...";
		default:
			// "mejora la descripción" ya no es una tool: es un paso posterior
			// determinista del backend y no emite eventos tool (spec 002, auditoría).
			return "Ejecutando una acción...";
	}
}

/**
 * Botón flotante del agente de IA con modal de chat integrado.
 * Aparece en todas las vistas autenticadas (excepto auth).
 */
export function AgentChatButton() {
	const [isOpen, setIsOpen] = useState(false);
	const [messages, setMessages] = useState<AgentMessage[]>([]);
	// Sesión de conversación: vive solo en memoria de la pestaña (se pierde al cerrar).
	const [sessionId, setSessionId] = useState<string | null>(null);
	const [input, setInput] = useState("");
	const [isLoading, setIsLoading] = useState(false);
	// Streaming progresivo: contenido parcial del agente y tool en ejecución.
	const [streamingText, setStreamingText] = useState<string | null>(null);
	const [toolLabel, setToolLabel] = useState<string | null>(null);
	// Modo básico (HU-05): la IA está degradada (sin cuota o proveedores caídos).
	// Muestra un badge en el header y deshabilita las sugerencias de escritura.
	const [basicMode, setBasicMode] = useState(false);
	const messagesEndRef = useRef<HTMLDivElement>(null);
	const inputRef = useRef<HTMLInputElement>(null);

	// Auto-scroll al último mensaje (también durante el streaming token a token).
	// El guard referencia ambas dependencias para que el efecto se re-ejecute en
	// cada cambio sin dependencias excedentes (con mensajes vacíos el ref no está
	// montado y el scroll ya era un no-op, así que el guard no altera el flujo).
	useEffect(() => {
		if (messages.length === 0 && streamingText === null) return;
		messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
	}, [messages, streamingText]);

	// Focus en el input cuando se abre el modal
	useEffect(() => {
		if (isOpen) {
			setTimeout(() => inputRef.current?.focus(), 100);
		}
	}, [isOpen]);

	// Al abrir el chat con una sesión activa, se recupera el historial persistido
	// para no perder el hilo de la conversación durante la sesión.
	useEffect(() => {
		if (!isOpen || !sessionId) return;
		let cancelled = false;
		agentApi
			.listSessionMessages(sessionId)
			.then((history) => {
				if (!cancelled) setMessages(history);
			})
			.catch(() => {
				// Si la descarga falla, se conserva el historial ya cargado en memoria.
			});
		return () => {
			cancelled = true;
		};
	}, [isOpen, sessionId]);

	const handleSend = async (e: FormEvent) => {
		e.preventDefault();
		const text = input.trim();
		if (!text || isLoading) return;

		// Mensaje del usuario
		const userMessage: AgentMessage = {
			id: crypto.randomUUID(),
			role: "user",
			content: text,
			timestamp: new Date(),
		};

		setMessages((prev) => [...prev, userMessage]);
		setInput("");
		setIsLoading(true);
		setStreamingText(null);
		setToolLabel(null);

		// Sesión activa: se actualiza con el evento meta (el closure no ve los setState).
		let activeSessionId = sessionId;
		let receivedToken = false;

		const pushAgentMessage = (content: string, provider?: string) => {
			const agentMessage: AgentMessage = {
				id: crypto.randomUUID(),
				role: "agent",
				content,
				timestamp: new Date(),
				...(provider ? { provider } : {}),
			};
			setMessages((prev) => [...prev, agentMessage]);
		};

		try {
			// Stream progresivo (fetch + ReadableStream): tokens token a token.
			await agentApi.sendMessageStream(text, activeSessionId ?? undefined, {
				onMeta: (meta) => {
					activeSessionId = meta.sessionId;
					setSessionId(meta.sessionId);
				},
				onToken: (delta) => {
					receivedToken = true;
					setToolLabel(null);
					setStreamingText((prev) => (prev ?? "") + delta);
				},
				onTool: (name, status) => {
					setToolLabel(status === "start" ? getToolLabel(name) : null);
				},
				onDone: (done) => {
					// done.reply es la respuesta autoritativa (reemplaza los tokens parciales).
					setStreamingText(null);
					setToolLabel(null);
					// HU-05: el badge aparece con mode 'basic' y desaparece al volver a
					// 'full' o 'fastpath'.
					setBasicMode(done.mode === "basic");
					pushAgentMessage(done.reply, done.provider);
				},
			});
		} catch {
			// Si el stream falló antes del primer token, un único reintento con /chat.
			if (!receivedToken) {
				try {
					const response = await agentApi.sendMessage(
						text,
						activeSessionId ?? undefined,
					);
					setSessionId(response.sessionId);
					setBasicMode(response.mode === "basic");
					pushAgentMessage(response.reply, response.provider);
				} catch {
					pushAgentMessage(
						"Lo siento, hubo un error al procesar tu mensaje. Inténtalo de nuevo.",
					);
				}
			} else {
				pushAgentMessage(
					"El agente no pudo completar la respuesta. Inténtalo de nuevo.",
				);
			}
		} finally {
			setIsLoading(false);
			setStreamingText(null);
			setToolLabel(null);
		}
	};

	return (
		<>
			{/* Botón flotante */}
			<button
				type="button"
				onClick={() => setIsOpen(true)}
				className="fixed bottom-20 right-4 z-40 flex size-14 items-center justify-center rounded-full bg-primary-600 text-white shadow-lg shadow-primary-600/30 transition-all hover:scale-105 hover:bg-primary-700 active:scale-95 md:bottom-6 md:right-6"
				aria-label="Abrir chat del agente"
			>
				<MessageCircle className="size-6" />
			</button>

			{/* Modal de chat */}
			{isOpen && (
				<div className="fixed inset-0 z-50 flex items-end justify-end p-0 md:items-center md:justify-end md:p-6">
					{/* Backdrop */}
					<div
						className="absolute inset-0 bg-black/40 backdrop-blur-sm"
						onClick={() => setIsOpen(false)}
						aria-hidden="true"
					/>

					{/* Panel del chat */}
					<div className="relative flex h-full w-full max-w-md flex-col overflow-hidden rounded-t-2xl bg-worklyst-surface shadow-2xl md:h-[600px] md:max-h-[calc(100dvh-3rem)] md:rounded-2xl">
						{/* Header */}
						<div className="flex items-center justify-between border-b border-worklyst-border px-4 py-3">
							<div className="flex items-center gap-3">
								<div className="flex size-9 items-center justify-center rounded-full bg-primary-100">
									<Bot className="size-5 text-primary-600" />
								</div>
								<div>
									<div className="flex items-center gap-2">
										<h3 className="text-sm font-semibold text-worklyst-text">
											Asistente WorkLyst
										</h3>
										{/* Badge de modo básico (HU-05): IA degradada sin cuota */}
										{basicMode && (
											<span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-medium text-amber-700">
												Modo básico
											</span>
										)}
									</div>
									<p className="text-xs text-worklyst-text-sub">
										Pregúntame sobre tus proyectos y tareas
									</p>
								</div>
							</div>
							<button
								type="button"
								onClick={() => setIsOpen(false)}
								className="rounded-lg p-1.5 text-worklyst-text-sub transition-colors hover:bg-worklyst-bg hover:text-worklyst-text"
								aria-label="Cerrar chat"
							>
								<X className="size-5" />
							</button>
						</div>

						{/* Mensajes */}
						<div className="flex-1 overflow-y-auto px-4 py-4">
							{messages.length === 0 ? (
								<div className="flex h-full flex-col items-center justify-center text-center">
									<div className="mb-3 flex size-16 items-center justify-center rounded-full bg-primary-50">
										<Bot className="size-8 text-primary-400" />
									</div>
									<p className="text-sm font-medium text-worklyst-text">
										¡Hola! Soy tu asistente
									</p>
									<p className="mt-1 max-w-[240px] text-xs text-worklyst-text-sub">
										Puedo ayudarte a crear proyectos, ver tareas, asignar
										responsables y más.
									</p>
									<div className="mt-4 flex flex-wrap justify-center gap-2">
										{[
											{ label: "¿Qué proyectos tengo?", action: false },
											{ label: "Crea un proyecto", action: true },
											{ label: "¿Qué tareas tengo?", action: false },
										].map((suggestion) => (
											<button
												key={suggestion.label}
												type="button"
												onClick={() => {
													setInput(suggestion.label);
													inputRef.current?.focus();
												}}
												// HU-05: en modo básico las sugerencias de escritura
												// están deshabilitadas (no se pueden ejecutar).
												disabled={basicMode && suggestion.action}
												className="rounded-full border border-worklyst-border bg-worklyst-bg px-3 py-1.5 text-xs text-worklyst-text-sub transition-colors hover:border-primary-300 hover:text-primary-600 disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:border-worklyst-border disabled:hover:text-worklyst-text-sub"
											>
												{suggestion.label}
											</button>
										))}
									</div>
								</div>
							) : (
								<div className="space-y-4">
									{messages.map((msg) => (
										<div
											key={msg.id}
											className={`flex gap-2 ${msg.role === "user" ? "flex-row-reverse" : "flex-row"}`}
										>
											<div
												className={`flex size-7 shrink-0 items-center justify-center rounded-full ${
													msg.role === "user"
														? "bg-primary-600 text-white"
														: "bg-primary-100"
												}`}
											>
												{msg.role === "user" ? (
													<User className="size-4" />
												) : (
													<Bot className="size-4 text-primary-600" />
												)}
											</div>
											<div
												className={`max-w-[80%] rounded-2xl px-3.5 py-2.5 text-sm ${
													msg.role === "user"
														? "bg-primary-600 text-white"
														: "bg-worklyst-bg text-worklyst-text"
												}`}
											>
												<p className="whitespace-pre-wrap leading-relaxed">
													{msg.content}
												</p>
												{msg.provider && (
													<p
														className={`mt-1 text-[10px] ${msg.role === "user" ? "text-primary-200" : "text-worklyst-text-sub"}`}
													>
														via {msg.provider}
													</p>
												)}
											</div>
										</div>
									))}

									{/* Burbuja en streaming: contenido progresivo token a token */}
									{streamingText !== null && (
										<div className="flex gap-2">
											<div className="flex size-7 shrink-0 items-center justify-center rounded-full bg-primary-100">
												<Bot className="size-4 text-primary-600" />
											</div>
											<div className="max-w-[80%] rounded-2xl bg-worklyst-bg px-3.5 py-2.5 text-sm text-worklyst-text">
												<p className="whitespace-pre-wrap leading-relaxed">
													{streamingText}
												</p>
											</div>
										</div>
									)}

									{/* Indicador de carga: cambia según la fase del stream */}
									{isLoading && (
										<div className="flex gap-2">
											<div className="flex size-7 shrink-0 items-center justify-center rounded-full bg-primary-100">
												<Bot className="size-4 text-primary-600" />
											</div>
											<div className="rounded-2xl bg-worklyst-bg px-3.5 py-2.5">
												<div className="flex items-center gap-2">
													<Loader2 className="size-4 animate-spin text-primary-600" />
													<span className="text-xs text-worklyst-text-sub">
														{toolLabel ??
															(streamingText !== null
																? "Escribiendo..."
																: "Pensando...")}
													</span>
												</div>
											</div>
										</div>
									)}

									<div ref={messagesEndRef} />
								</div>
							)}
						</div>

						{/* Input */}
						<form
							onSubmit={handleSend}
							className="border-t border-worklyst-border px-4 py-3"
						>
							<div className="flex items-center gap-2">
								<input
									ref={inputRef}
									type="text"
									value={input}
									onChange={(e) => setInput(e.target.value)}
									placeholder="Escribe tu mensaje..."
									disabled={isLoading}
									className="flex-1 rounded-xl border border-worklyst-border bg-worklyst-bg px-4 py-2.5 text-sm text-worklyst-text placeholder:text-worklyst-text-sub/50 focus:border-primary-400 focus:outline-none focus:ring-2 focus:ring-primary-100 disabled:opacity-50"
								/>
								<button
									type="submit"
									disabled={!input.trim() || isLoading}
									className="flex size-10 items-center justify-center rounded-xl bg-primary-600 text-white transition-all hover:bg-primary-700 active:scale-95 disabled:cursor-not-allowed disabled:opacity-50"
									aria-label="Enviar mensaje"
								>
									<Send className="size-4" />
								</button>
							</div>
						</form>
					</div>
				</div>
			)}
		</>
	);
}
