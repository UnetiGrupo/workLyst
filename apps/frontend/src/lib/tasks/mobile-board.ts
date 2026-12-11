/** Funciones puras del tablero móvil: tabs de estado y swipe entre estados. */
import type { Task, TaskStatusKey } from "#/lib/tasks/types";

export const MOBILE_BOARD_TABS = [
	"pending",
	"in_progress",
	"completed",
] as const;

export type MobileBoardTabKey = (typeof MOBILE_BOARD_TABS)[number];

export type SwipeDirection = "next" | "prev";

/** Desplazamiento horizontal mínimo para cambiar de estado (px). */
export const SWIPE_THRESHOLD_PX = 80;

/**
 * Tab donde vive una tarea en móvil. "Vencida" sigue siendo un estado en el
 * backend: mientras lo sea, sus tareas se muestran en Pendiente. Cuando pase a
 * ser un flag, basta con cambiar esta función.
 */
export function getMobileTabKey(statusKey: TaskStatusKey): MobileBoardTabKey {
	return statusKey === "overdue" ? "pending" : statusKey;
}

/** Agrupa las tareas por tab móvil, con las más recientes primero. */
export function groupTasksByMobileTab(
	tasks: Task[],
): Record<MobileBoardTabKey, Task[]> {
	const groups: Record<MobileBoardTabKey, Task[]> = {
		pending: [],
		in_progress: [],
		completed: [],
	};
	for (const task of tasks) {
		groups[getMobileTabKey(task.statusKey)].push(task);
	}
	for (const key of MOBILE_BOARD_TABS) {
		groups[key].sort(
			(a, b) =>
				new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
		);
	}
	return groups;
}

/** Derecha = estado siguiente, izquierda = estado anterior; null si no supera el umbral. */
export function resolveSwipeDirection(offsetX: number): SwipeDirection | null {
	if (offsetX >= SWIPE_THRESHOLD_PX) {
		return "next";
	}
	if (offsetX <= -SWIPE_THRESHOLD_PX) {
		return "prev";
	}
	return null;
}

/** Estado destino del swipe, o null si no hay estado en esa dirección. */
export function getSwipeTarget(
	tabKey: MobileBoardTabKey,
	direction: SwipeDirection,
): MobileBoardTabKey | null {
	const index =
		MOBILE_BOARD_TABS.indexOf(tabKey) + (direction === "next" ? 1 : -1);
	return MOBILE_BOARD_TABS[index] ?? null;
}
