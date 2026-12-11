import { Bot, Loader2, MessageCircle, Send, User, X } from "lucide-react";
import {
	AnimatePresence,
	motion,
	type PanInfo,
	useDragControls,
} from "motion/react";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { type AgentMessage, agentApi } from "#/lib/agent/agent-api";
import {
	hasDataMutation,
	notifyAgentDataChanged,
} from "#/lib/agent/agent-data-events";

/** Paso individual del timeline de progreso del agente. */
interface AgentStep {
	id: string;
	label: string;
	status: "running" | "done" | "error";
	/** Nombre de la tool: permite agrupar operaciones consecutivas del mismo tipo. */
	toolName?: string;
	/** Total de operaciones del grupo (solo cuando aplica agrupación). */
	total?: number;
	/** Operaciones del grupo ya completadas. */
	completed?: number;
}

/** Etiqueta visible (español) mientras se ejecuta una tool del agente. */
function getToolLabel(name: string, args?: Record<string, unknown>): string {
	const projectName = args?.name as string | undefined;
	const taskTitle = args?.title as string | undefined;

	switch (name) {
		case "list_projects":
			return "Consultando tus proyectos...";
		case "list_tasks":
			return "Consultando tus tareas...";
		case "create_project":
			return projectName
				? `Creando proyecto "${projectName}"...`
				: "Creando el proyecto...";
		case "create_task":
			return taskTitle
				? `Creando tarea "${taskTitle}"...`
				: "Creando la tarea...";
		case "update_project":
			return projectName
				? `Actualizando proyecto "${projectName}"...`
				: "Actualizando el proyecto...";
		case "update_task":
			return taskTitle
				? `Actualizando tarea "${taskTitle}"...`
				: "Actualizando la tarea...";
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

/** Etiqueta agregada (español) para un grupo de tools consecutivas del mismo tipo. */
function getGroupedLabel(toolName: string, total: number): string {
	const plural = total > 1;
	switch (toolName) {
		case "create_task":
			return plural ? `Creando ${total} tareas...` : "Creando tarea...";
		case "create_project":
			return plural ? `Creando ${total} proyectos...` : "Creando proyecto...";
		case "update_task":
			return plural
				? `Actualizando ${total} tareas...`
				: "Actualizando tarea...";
		case "update_project":
			return plural
				? `Actualizando ${total} proyectos...`
				: "Actualizando proyecto...";
		case "add_project_member":
			return plural ? `Agregando ${total} miembros...` : "Agregando miembro...";
		default:
			return `Ejecutando ${total} acciones...`;
	}
}

/**
 * Botón flotante del agente de IA con modal de chat integrado.
 * Aparece en todas las vistas autenticadas (excepto auth).
 */
export function AgentChatButton() {
	const [isOpen, setIsOpen] = useState(false);
	const dragControls = useDragControls();
	const [messages, setMessages] = useState<AgentMessage[]>([]);
	// Sesión de conversación: vive solo en memoria de la pestaña (se pierde al cerrar).
	const [sessionId, setSessionId] = useState<string | null>(null);
	const [input, setInput] = useState("");
	const [isLoading, setIsLoading] = useState(false);
	// Streaming progresivo: contenido parcial del agente y tool en ejecución.
	const [streamingText, setStreamingText] = useState<string | null>(null);
	// Timeline de progreso: pasos de tools ejecutadas, en curso o con error.
	const [steps, setSteps] = useState<AgentStep[]>([]);
	// Modo básico (HU-05): la IA está degradada (sin cuota o proveedores caídos).
	// Muestra un badge en el header y deshabilita las sugerencias de escritura.
	const [basicMode, setBasicMode] = useState(false);
	const messagesEndRef = useRef<HTMLDivElement>(null);
	const inputRef = useRef<HTMLInputElement>(null);
	// Timeouts pendientes de la transición suave "running → done" (300 ms).
	// Se cancelan si llega otro tool:start (progreso secuencial) o al
	// finalizar el stream, para que no marquen pasos de un envío anterior.
	const pendingTimeouts = useRef<ReturnType<typeof setTimeout>[]>([]);

	// Auto-scroll al último mensaje y a los pasos del timeline durante el streaming.
	useEffect(() => {
		if (messages.length === 0 && streamingText === null && steps.length === 0) {
			return;
		}
		messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
	}, [messages, streamingText, steps]);

	// Focus en el input cuando se abre el modal
	useEffect(() => {
		if (isOpen) {
			setTimeout(() => inputRef.current?.focus(), 100);
		}
	}, [isOpen]);

	// Referencia a la sesión vigente: permite leerla al abrir el chat sin que
	// su cambio (que ocurre al responder el agente) dispare una recarga.
	const sessionIdRef = useRef<string | null>(null);
	sessionIdRef.current = sessionId;

	// Al ABRIR el chat con una sesión activa se recupera el historial persistido.
	// Solo depende de isOpen: si dependiera de sessionId, cada respuesta del agente
	// (que actualiza la sesión) sobrescribiría los mensajes locales recién enviados.
	useEffect(() => {
		if (!isOpen) return;
		const currentSessionId = sessionIdRef.current;
		if (!currentSessionId) return;
		let cancelled = false;
		agentApi
			.listSessionMessages(currentSessionId)
			.then((history) => {
				if (!cancelled) setMessages(history);
			})
			.catch(() => {
				// Si la descarga falla, se conserva el historial ya cargado en memoria.
			});
		return () => {
			cancelled = true;
		};
	}, [isOpen]);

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
		setSteps([]);

		// Sesión activa: se actualiza con el evento meta (el closure no ve los setState).
		let activeSessionId = sessionId;
		let receivedToken = false;
		// Una tool ya ejecutada no se reintenta: repetir el envío duplicaría la acción.
		let toolStarted = false;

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
					// Los steps completados permanecen visibles: el timeline conserva
					// el progreso histórico mientras el agente escribe la respuesta.
					setStreamingText((prev) => (prev ?? "") + delta);
				},
				onTool: (name, status, args) => {
					if (status === "start") {
						toolStarted = true;
						// Progreso secuencial: cancelar cualquier transición "done"
						// pendiente antes de registrar la nueva tool.
						pendingTimeouts.current.forEach(clearTimeout);
						pendingTimeouts.current = [];

						setSteps((prev) => {
							const updated = [...prev];
							const last = updated[updated.length - 1];
							// Agrupación: tools consecutivas del mismo tipo comparten un
							// único paso. Si el paso estaba "done", vuelve a "running"
							// porque hay más operaciones del mismo tipo en curso.
							if (
								last &&
								last.toolName === name &&
								(last.status === "running" || last.status === "done")
							) {
								updated[updated.length - 1] = {
									...last,
									total: (last.total ?? 1) + 1,
									status: "running",
								};
								return updated;
							}
							// Tool de tipo distinto: romper la agrupación marcando el
							// paso "running" anterior como "done" inmediatamente (sin
							// timeout) para que el progreso se vea secuencial.
							// (Búsqueda manual en reversa: findLastIndex requiere lib ES2023.)
							for (let i = updated.length - 1; i >= 0; i--) {
								if (updated[i].status === "running") {
									updated[i] = { ...updated[i], status: "done" };
									break;
								}
							}
							const step: AgentStep = {
								id: crypto.randomUUID(),
								label: getToolLabel(name, args),
								toolName: name,
								total: 1,
								completed: 0,
								status: "running",
							};
							return [...updated, step];
						});
					} else {
						// status === "end": completar una operación del paso "running".
						// Si el paso es un grupo y aún quedan operaciones, permanece
						// "running"; si no, se programa la transición suave a "done".
						setSteps((prev) => {
							const updated = [...prev];
							for (let i = updated.length - 1; i >= 0; i--) {
								if (updated[i].status === "running") {
									const step = updated[i];
									const completed = (step.completed ?? 0) + 1;
									updated[i] = { ...step, completed };
									if (step.total === undefined || completed >= step.total) {
										// Transición suave (300 ms): NO marcar "done" al
										// instante; si antes llegan más tools del mismo tipo,
										// el timeout se cancela y el grupo continúa.
										const timeoutId = setTimeout(() => {
											setSteps((pendingSteps) => {
												const pending = [...pendingSteps];
												for (let j = pending.length - 1; j >= 0; j--) {
													if (pending[j].status === "running") {
														pending[j] = { ...pending[j], status: "done" };
														break;
													}
												}
												return pending;
											});
										}, 300);
										pendingTimeouts.current.push(timeoutId);
									}
									break;
								}
							}
							return updated;
						});
					}
				},
				onDone: (done) => {
					// done.reply es la respuesta autoritativa (reemplaza los tokens parciales).
					setStreamingText(null);
					setSteps([]);
					// HU-05: el badge aparece con mode 'basic' y desaparece al volver a
					// 'full' o 'fastpath'.
					setBasicMode(done.mode === "basic");
					pushAgentMessage(done.reply, done.provider);
					// Si el agente modificó datos, las vistas que los muestran se recargan.
					if (hasDataMutation(done.toolCallsUsed)) {
						notifyAgentDataChanged();
					}
				},
			});
		} catch {
			// Si el stream falló, marcar el último step "running" como "error"
			// para que el usuario vea qué acción falló en el timeline.
			setSteps((prev) => {
				const updated = [...prev];
				for (let i = updated.length - 1; i >= 0; i--) {
					if (updated[i].status === "running") {
						updated[i] = { ...updated[i], status: "error" };
						break;
					}
				}
				return updated;
			});
			// Si el stream falló antes del primer token y sin ejecutar tools, un único
			// reintento con /chat. Con tools ya ejecutadas no se reintenta (duplicaría datos).
			if (!receivedToken && !toolStarted) {
				try {
					const response = await agentApi.sendMessage(
						text,
						activeSessionId ?? undefined,
					);
					setSessionId(response.sessionId);
					setBasicMode(response.mode === "basic");
					pushAgentMessage(response.reply, response.provider);
					// Refrescar UI si el fallback también modificó datos
					if (hasDataMutation(response.toolCallsUsed)) {
						notifyAgentDataChanged();
					}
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
			// Limpiar timeouts pendientes de la transición suave "running → done":
			// ninguno debe sobrevivir al envío actual.
			pendingTimeouts.current.forEach(clearTimeout);
			pendingTimeouts.current = [];
			setIsLoading(false);
			setStreamingText(null);
			// Los steps NO se limpian aquí: en éxito ya se limpiaron en onDone,
			// en error permanecen visibles para que el usuario vea qué falló.
			// Se limpian al enviar el siguiente mensaje.
		}
	};

	// Cierra el sheet si se arrastra lo suficiente o con un flick hacia abajo.
	const handleSheetDragEnd = (_event: unknown, info: PanInfo) => {
		if (info.offset.y > 120 || info.velocity.y > 500) {
			setIsOpen(false);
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
			<AnimatePresence>
				{isOpen && (
					<div className="fixed inset-0 z-50 flex items-end justify-center p-0 md:items-center md:justify-end md:p-6">
						{/* Backdrop */}
						<motion.div
							initial={{ opacity: 0 }}
							animate={{ opacity: 1 }}
							exit={{ opacity: 0 }}
							className="absolute inset-0 bg-black/40 backdrop-blur-sm"
							onClick={() => setIsOpen(false)}
							aria-hidden="true"
						/>

						{/* Panel del chat: bottom sheet en móvil, tarjeta flotante en md+ */}
						<motion.div
							drag="y"
							dragControls={dragControls}
							dragListener={false}
							dragConstraints={{ top: 0, bottom: 0 }}
							dragElastic={{ top: 0, bottom: 0.4 }}
							onDragEnd={handleSheetDragEnd}
							initial={{ y: "100%" }}
							animate={{ y: 0 }}
							exit={{ y: "100%" }}
							transition={{ type: "spring", stiffness: 300, damping: 30 }}
							className="relative flex h-[75dvh] w-full max-w-md flex-col overflow-hidden rounded-t-2xl bg-worklyst-surface shadow-2xl md:h-[600px] md:max-h-[calc(100dvh-3rem)] md:rounded-2xl"
						>
							{/* Asa para arrastrar el sheet (solo móvil) */}
							<div
								onPointerDown={(event) => dragControls.start(event)}
								className="flex touch-none cursor-grab justify-center pt-2.5 pb-1 md:hidden"
								aria-hidden="true"
							>
								<span className="h-1.5 w-10 rounded-full bg-worklyst-border" />
							</div>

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

										{/* Timeline de progreso: muestra todas las acciones ejecutadas/en progreso */}
										{isLoading && steps.length > 0 && (
											<div className="flex gap-2">
												<div className="flex size-7 shrink-0 items-center justify-center rounded-full bg-primary-100">
													<Bot className="size-4 text-primary-600" />
												</div>
												<div className="flex-1 rounded-2xl bg-worklyst-bg px-3.5 py-2.5">
													<div className="space-y-2">
														{steps.map((step) => (
															<div
																key={step.id}
																className="flex items-start gap-2"
															>
																{/* Ícono de estado */}
																<div className="flex size-5 shrink-0 items-center justify-center pt-0.5">
																	{step.status === "running" && (
																		<Loader2 className="size-4 animate-spin text-primary-600" />
																	)}
																	{step.status === "done" && (
																		<div className="flex size-4 items-center justify-center rounded-full bg-green-500">
																			<svg
																				aria-hidden="true"
																				className="size-3 text-white"
																				fill="none"
																				viewBox="0 0 24 24"
																				stroke="currentColor"
																				strokeWidth={3}
																			>
																				<path
																					strokeLinecap="round"
																					strokeLinejoin="round"
																					d="M5 13l4 4L19 7"
																				/>
																			</svg>
																		</div>
																	)}
																	{step.status === "error" && (
																		<div className="flex size-4 items-center justify-center rounded-full bg-red-500">
																			<svg
																				aria-hidden="true"
																				className="size-3 text-white"
																				fill="none"
																				viewBox="0 0 24 24"
																				stroke="currentColor"
																				strokeWidth={3}
																			>
																				<path
																					strokeLinecap="round"
																					strokeLinejoin="round"
																					d="M6 18L18 6M6 6l12 12"
																				/>
																			</svg>
																		</div>
																	)}
																</div>
																{/* Label del paso */}
																<span
																	className={`text-xs leading-relaxed ${
																		step.status === "running"
																			? "text-worklyst-text font-medium"
																			: step.status === "done"
																				? "text-worklyst-text-sub"
																				: "text-red-600"
																	}`}
																>
																	{step.total !== undefined && step.total > 1
																		? `${getGroupedLabel(step.toolName ?? "", step.total)} (${step.completed ?? 0}/${step.total})`
																		: step.label}
																</span>
															</div>
														))}
													</div>
												</div>
											</div>
										)}

										{/* Indicador de carga cuando NO hay steps (aún no ha empezado ninguna tool) */}
										{isLoading && steps.length === 0 && (
											<div className="flex gap-2">
												<div className="flex size-7 shrink-0 items-center justify-center rounded-full bg-primary-100">
													<Bot className="size-4 text-primary-600" />
												</div>
												<div className="rounded-2xl bg-worklyst-bg px-3.5 py-2.5">
													<div className="flex items-center gap-2">
														<Loader2 className="size-4 animate-spin text-primary-600" />
														<span className="text-xs text-worklyst-text-sub">
															{streamingText !== null
																? "Escribiendo..."
																: "Pensando..."}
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
						</motion.div>
					</div>
				)}
			</AnimatePresence>
		</>
	);
}
