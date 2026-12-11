/**
 * Notificación de cambios de datos originados por el agente.
 *
 * El frontend no usa caché de queries: los datos viven en hooks con estado
 * local. Cuando el agente modifica proyectos o tareas, emite este evento de
 * ventana para que los hooks afectados recarguen sus datos sin necesidad de
 * recargar la página.
 */

/** Nombre del evento de ventana que señala una modificación de datos. */
export const AGENT_DATA_CHANGED_EVENT = "worklyst:agent-data-changed";

/** Tools del agente que modifican proyectos, tareas o miembros. */
const DATA_MUTATING_TOOLS: ReadonlySet<string> = new Set([
	"create_project",
	"create_task",
	"update_project",
	"update_task",
	"add_project_member",
]);

/** Indica si alguna de las tools usadas en un envío modificó datos. */
export function hasDataMutation(toolCallsUsed: readonly string[]): boolean {
	return toolCallsUsed.some((name) => DATA_MUTATING_TOOLS.has(name));
}

/** Emite el evento de cambio de datos para que los hooks se recarguen. */
export function notifyAgentDataChanged(): void {
	globalThis.dispatchEvent?.(new Event(AGENT_DATA_CHANGED_EVENT));
}

/**
 * Suscribe un callback a los cambios de datos del agente.
 * Devuelve la función de limpieza para usarla en el cleanup de un efecto.
 */
export function subscribeAgentDataChanged(callback: () => void): () => void {
	globalThis.addEventListener?.(AGENT_DATA_CHANGED_EVENT, callback);
	return () => {
		globalThis.removeEventListener?.(AGENT_DATA_CHANGED_EVENT, callback);
	};
}
