import { useState, useRef, useEffect, type FormEvent } from "react";
import { MessageCircle, X, Send, Bot, User, Loader2 } from "lucide-react";
import { agentApi, type AgentMessage } from "#/lib/agent/agent-api";

/**
 * Botón flotante del agente de IA con modal de chat integrado.
 * Aparece en todas las vistas autenticadas (excepto auth).
 */
export function AgentChatButton() {
  const [isOpen, setIsOpen] = useState(false);
  const [messages, setMessages] = useState<AgentMessage[]>([]);
  const [input, setInput] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  // Auto-scroll al último mensaje
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages]);

  // Focus en el input cuando se abre el modal
  useEffect(() => {
    if (isOpen) {
      setTimeout(() => inputRef.current?.focus(), 100);
    }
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

    try {
      const response = await agentApi.sendMessage(text);

      const agentMessage: AgentMessage = {
        id: crypto.randomUUID(),
        role: "agent",
        content: response.reply,
        timestamp: new Date(),
        provider: response.provider,
      };

      setMessages((prev) => [...prev, agentMessage]);
    } catch (error) {
      const errorMessage: AgentMessage = {
        id: crypto.randomUUID(),
        role: "agent",
        content: "Lo siento, hubo un error al procesar tu mensaje. Inténtalo de nuevo.",
        timestamp: new Date(),
      };
      setMessages((prev) => [...prev, errorMessage]);
    } finally {
      setIsLoading(false);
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
                  <h3 className="text-sm font-semibold text-worklyst-text">
                    Asistente WorkLyst
                  </h3>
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
                      "¿Qué proyectos tengo?",
                      "Crea un proyecto",
                      "¿Qué tareas tengo?",
                    ].map((suggestion) => (
                      <button
                        key={suggestion}
                        type="button"
                        onClick={() => {
                          setInput(suggestion);
                          inputRef.current?.focus();
                        }}
                        className="rounded-full border border-worklyst-border bg-worklyst-bg px-3 py-1.5 text-xs text-worklyst-text-sub transition-colors hover:border-primary-300 hover:text-primary-600"
                      >
                        {suggestion}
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

                  {/* Indicador de carga */}
                  {isLoading && (
                    <div className="flex gap-2">
                      <div className="flex size-7 shrink-0 items-center justify-center rounded-full bg-primary-100">
                        <Bot className="size-4 text-primary-600" />
                      </div>
                      <div className="rounded-2xl bg-worklyst-bg px-3.5 py-2.5">
                        <div className="flex items-center gap-2">
                          <Loader2 className="size-4 animate-spin text-primary-600" />
                          <span className="text-xs text-worklyst-text-sub">
                            Pensando...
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
