/** Tarjeta de tarea arrastrable del tablero Kanban (drag de mouse y touch). */
import { ArrowUpRight, Calendar } from "lucide-react";
import { motion } from "motion/react";
import {
	type KeyboardEvent as ReactKeyboardEvent,
	type MouseEvent as ReactMouseEvent,
	type PointerEvent as ReactPointerEvent,
	useCallback,
	useEffect,
	useRef,
	useState,
} from "react";

import { Avatar } from "#/components/common/avatar";
import {
	DRAG_TASK_ID_TYPE,
	DRAG_TASK_STATUS_TYPE,
	isTaskStatusKey,
} from "#/lib/tasks/dnd";
import { formatDueDate } from "#/lib/tasks/format-date";
import type { Task, TaskStatusKey } from "#/lib/tasks/types";

/** Retención sobre la tarjeta antes de activar el drag en touch (ms). */
const TOUCH_HOLD_MS = 150;
/** Desplazamiento mínimo del dedo para activar el drag en touch (px). */
const TOUCH_MOVE_THRESHOLD_PX = 8;
/** Marca que ponen las columnas para ser localizables en el drag táctil. */
const DROP_COLUMN_SELECTOR = "[data-drop-column]";

/**
 * Badge de estado especial para tareas con flags (vencida, agente, etc.).
 * Fondo y color según el tipo de estado.
 */
function StatusBadge({
	label,
	type,
}: {
	label: string;
	type: "overdue" | "agent" | "review";
}) {
	const style = {
		overdue: "bg-red-50 text-red-700 border-red-200",
		agent: "bg-blue-50 text-blue-700 border-blue-200",
		review: "bg-amber-50 text-amber-700 border-amber-200",
	}[type];

	return (
		<span
			className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-medium ${style}`}
		>
			{label}
		</span>
	);
}

/**
 * Determina qué badge mostrar según los flags de la tarea.
 * Prioridad: vencida > review > agent
 */
function getTaskBadge(task: Task) {
	if (task.isOverdue && task.dueDate) {
		return {
			label: `Vencida · ${formatDueDate(task.dueDate)}`,
			type: "overdue" as const,
		};
	}
	if (task.isOverdue && !task.dueDate) {
		return { label: "Vencida", type: "overdue" as const };
	}
	if (task.agentStatus === "Listo para revisar") {
		return { label: task.agentStatus, type: "review" as const };
	}
	if (task.agentStatus) {
		return { label: task.agentStatus, type: "agent" as const };
	}
	return null;
}

interface TaskCardProps {
	task: Task;
	/** Color de referencia de la columna cuando la tarea no trae el suyo. */
	columnColor: string;
	/** Abrir el inspector de detalle de esta tarea. */
	onOpenDetails: (task: Task) => void;
	/** `false` en la columna Vencida: sus tarjetas no se pueden arrastrar. */
	canDrag: boolean;
	/** Mover la tarea a otra columna (mouse y touch); lógica en el hook. */
	onMoveTask: (
		taskId: string,
		fromStatus: TaskStatusKey,
		toStatus: TaskStatusKey,
	) => Promise<void>;
}

export function TaskCard({
	task,
	onOpenDetails,
	canDrag,
	onMoveTask,
}: TaskCardProps) {
	// `true` mientras la tarjeta sigue al cursor: feedback visual de arrastre.
	const [isDragging, setIsDragging] = useState(false);
	const pointerOriginRef = useRef<{ x: number; y: number } | null>(null);
	const suppressClickUntilRef = useRef(0);

	// La animación de layout usa ResizeObserver, ausente en jsdom: se desactiva
	// allí y las transiciones quedan cubiertas por animate/exit.
	const canUseLayout = typeof ResizeObserver !== "undefined";

	const markAsDragged = useCallback(() => {
		suppressClickUntilRef.current = Date.now() + 500;
	}, []);

	const handleDragStart = (event: DragEvent) => {
		if (!canDrag) {
			event.preventDefault();
			return;
		}
		const dataTransfer = event.dataTransfer;
		if (!dataTransfer) {
			return;
		}
		dataTransfer.effectAllowed = "move";
		dataTransfer.setData(DRAG_TASK_ID_TYPE, task.id);
		dataTransfer.setData(DRAG_TASK_STATUS_TYPE, task.statusKey);
		markAsDragged();
		setIsDragging(true);
	};

	const handleDragEnd = () => {
		setIsDragging(false);
	};

	const handlePointerDown = (event: ReactPointerEvent<HTMLElement>) => {
		if (event.button !== 0) return;
		pointerOriginRef.current = { x: event.clientX, y: event.clientY };
	};

	const handlePointerMove = (event: ReactPointerEvent<HTMLElement>) => {
		const origin = pointerOriginRef.current;
		if (
			origin &&
			Math.hypot(event.clientX - origin.x, event.clientY - origin.y) >
				TOUCH_MOVE_THRESHOLD_PX
		) {
			markAsDragged();
		}
	};

	const handlePointerUp = () => {
		pointerOriginRef.current = null;
	};

	const handleCardClick = (event: ReactMouseEvent<HTMLElement>) => {
		if (Date.now() < suppressClickUntilRef.current) {
			event.preventDefault();
			return;
		}
		event.currentTarget.focus();
		onOpenDetails(task);
	};

	const handleCardKeyDown = (event: ReactKeyboardEvent<HTMLElement>) => {
		if (event.key !== "Enter" && event.key !== " ") {
			return;
		}
		event.preventDefault();
		onOpenDetails(task);
	};

	/**
	 * Fallback táctil del drag nativo (no disponible en la mayoría de móviles):
	 * retención corta activa el drag, `elementFromPoint` localiza la columna
	 * destino y se usa el atributo `data-drag-over` como highlight.
	 */
	const handleTouchStart = useCallback(
		(event: TouchEvent) => {
			if (!canDrag || event.touches.length !== 1) {
				return;
			}
			const firstTouch = event.touches[0];
			if (!firstTouch) {
				return;
			}

			const startX = firstTouch.clientX;
			const startY = firstTouch.clientY;
			let isActive = false;
			let target: HTMLElement | null = null;
			let holdTimer: number | null = null;

			const begin = () => {
				isActive = true;
				markAsDragged();
				setIsDragging(true);
			};

			const clearHighlight = () => {
				if (target) {
					target.removeAttribute("data-drag-over");
					target = null;
				}
			};

			const finish = (attemptDrop: boolean) => {
				if (holdTimer !== null) {
					window.clearTimeout(holdTimer);
					holdTimer = null;
				}
				document.removeEventListener("touchmove", onMove);
				document.removeEventListener("touchend", onEnd);
				document.removeEventListener("touchcancel", onEnd);
				// Se captura el target antes de limpiar el highlight.
				const dropTarget = target;
				clearHighlight();
				if (isActive) {
					setIsDragging(false);
				}
				if (attemptDrop && isActive && dropTarget) {
					const toStatus = dropTarget.dataset.dropColumn;
					// La columna Vencida nunca acepta drops: se ignora aquí.
					if (isTaskStatusKey(toStatus) && toStatus !== task.statusKey) {
						void onMoveTask(task.id, task.statusKey, toStatus);
					}
				}
			};

			const onMove = (moveEvent: TouchEvent) => {
				const current = moveEvent.touches[0];
				if (!current) {
					return;
				}
				if (!isActive) {
					const distance = Math.hypot(
						current.clientX - startX,
						current.clientY - startY,
					);
					if (distance < TOUCH_MOVE_THRESHOLD_PX) {
						return;
					}
					begin();
				}
				// Evita el scroll de la página mientras la tarjeta está en el aire.
				moveEvent.preventDefault();

				const under =
					typeof document.elementFromPoint === "function"
						? document.elementFromPoint(current.clientX, current.clientY)
						: null;
				const column =
					under instanceof HTMLElement
						? under.closest<HTMLElement>(DROP_COLUMN_SELECTOR)
						: null;
				if (column !== target) {
					clearHighlight();
					target = column;
					const nextStatus = target?.dataset.dropColumn;
					// Solo resalta destinos válidos.
					if (target && isTaskStatusKey(nextStatus)) {
						target.setAttribute("data-drag-over", "true");
					}
				}
			};

			const onEnd = () => {
				// `touchend` no expone posición: se usa el último target conocido.
				finish(true);
			};

			holdTimer = window.setTimeout(() => {
				holdTimer = null;
				begin();
			}, TOUCH_HOLD_MS);

			document.addEventListener("touchmove", onMove, { passive: false });
			document.addEventListener("touchend", onEnd);
			document.addEventListener("touchcancel", onEnd);
		},
		[canDrag, markAsDragged, onMoveTask, task.id, task.statusKey],
	);

	// Motion sobreescribe los handlers de drag/touch con su firma de gestos:
	// los listeners nativos se cuelgan por ref para conservar el tipado DOM.
	const cardRef = useRef<HTMLElement | null>(null);
	const dragStartRef = useRef(handleDragStart);
	dragStartRef.current = handleDragStart;
	const dragEndRef = useRef(handleDragEnd);
	const touchStartRef = useRef(handleTouchStart);
	touchStartRef.current = handleTouchStart;

	useEffect(() => {
		const card = cardRef.current;
		if (!card) {
			return;
		}
		const onDragStart = (event: DragEvent) => {
			dragStartRef.current(event);
		};
		const onDragEnd = () => {
			dragEndRef.current();
		};
		const onTouchStart = (event: TouchEvent) => {
			touchStartRef.current(event);
		};
		card.addEventListener("dragstart", onDragStart);
		card.addEventListener("dragend", onDragEnd);
		card.addEventListener("touchstart", onTouchStart);
		return () => {
			card.removeEventListener("dragstart", onDragStart);
			card.removeEventListener("dragend", onDragEnd);
			card.removeEventListener("touchstart", onTouchStart);
		};
	}, []);

	const badge = getTaskBadge(task);

	return (
		<motion.article
			ref={cardRef}
			layout={canUseLayout}
			initial={{ opacity: 0, y: 8 }}
			animate={{ opacity: 1, y: 0 }}
			exit={{ opacity: 0, scale: 0.96 }}
			transition={{ duration: 0.2, ease: "easeOut" }}
			draggable={canDrag}
			role="button"
			tabIndex={0}
			aria-label={`Abrir detalles de tarea: ${task.title}`}
			aria-haspopup="dialog"
			data-testid="task-card"
			data-task-id={task.id}
			data-status={task.statusKey}
			onClick={handleCardClick}
			onKeyDown={handleCardKeyDown}
			onPointerDown={handlePointerDown}
			onPointerMove={handlePointerMove}
			onPointerUp={handlePointerUp}
			className={`group relative cursor-pointer rounded-lg border border-worklyst-border/80 bg-worklyst-tiza/70 p-3 transition-all duration-300 ease-out hover:-translate-y-0.5 hover:border-worklyst-border hover:bg-worklyst-surface hover:shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500/30 focus-visible:ring-offset-2 ${
				canDrag ? "cursor-grab active:cursor-grabbing" : ""
			} ${isDragging ? "opacity-40" : ""} ${task.isOptimistic ? "opacity-50" : ""}`}
		>
			{/* Título */}
			<div className="flex min-w-0 items-start justify-between gap-2">
				<h3 className="text-sm font-medium leading-snug text-worklyst-text line-clamp-2">
					{task.title}
				</h3>
				<ArrowUpRight
					aria-hidden="true"
					className="mt-0.5 size-3.5 shrink-0 text-worklyst-text-sub opacity-60 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100 md:opacity-0"
				/>
			</div>

			{/* Descripción (si existe) */}
			{task.description && (
				<p className="mt-2 text-xs leading-relaxed text-worklyst-text-sub line-clamp-2">
					{task.description}
				</p>
			)}

			{/* Footer: asignado + badge/fecha */}
			<div className="mt-3 flex items-center justify-between gap-2">
				{task.assignedToName ? (
					<div
						className="flex min-w-0 items-center gap-1.5"
						data-testid="task-assignee"
					>
						<Avatar name={task.assignedToName} size="sm" />
						<span className="truncate text-xs font-medium text-worklyst-text">
							{task.assignedToName}
						</span>
					</div>
				) : (
					<div className="min-w-0" />
				)}

				<div className="flex shrink-0 items-center gap-1.5">
					{badge && <StatusBadge label={badge.label} type={badge.type} />}
					{!badge && task.dueDate && (
						<span
							data-testid="task-due-date"
							className="inline-flex items-center gap-1 text-[11px] font-medium text-worklyst-text-sub"
						>
							<Calendar className="size-3" strokeWidth={1.5} />
							{formatDueDate(task.dueDate)}
						</span>
					)}
				</div>
			</div>
		</motion.article>
	);
}
