/** Columna del tablero Kanban: header y tarjetas. */
import { AnimatePresence } from "motion/react";
import { type DragEvent, useState } from "react";

import { TaskCard } from "#/components/tasks/task-card";
import {
	DRAG_TASK_ID_TYPE,
	DRAG_TASK_STATUS_TYPE,
	isTaskStatusKey,
} from "#/lib/tasks/dnd";
import type {
	KanbanColumn as KanbanColumnModel,
	Task,
	TaskStatusKey,
} from "#/lib/tasks/types";

interface KanbanColumnProps {
	column: KanbanColumnModel;
	/** Abrir el inspector de una tarjeta. */
	onOpenDetails: (task: Task) => void;
	/** Mover una tarea a esta u otra columna; lógica en el hook. */
	onMoveTask: (
		taskId: string,
		fromStatus: TaskStatusKey,
		toStatus: TaskStatusKey,
	) => Promise<void>;
}

export function KanbanColumn({
	column,
	onOpenDetails,
	onMoveTask,
}: KanbanColumnProps) {
	const [isDragOver, setIsDragOver] = useState(false);
	const isEmpty = column.tasks.length === 0;
	const isDroppableEmpty = isEmpty && column.key !== "overdue";

	const handleDragOver = (event: DragEvent<HTMLElement>) => {
		// La columna Vencida es de solo lectura: no acepta drops.
		if (column.key === "overdue") {
			return;
		}
		event.preventDefault();
		event.dataTransfer.dropEffect = "move";
		setIsDragOver(true);
	};

	const handleDragLeave = (event: DragEvent<HTMLElement>) => {
		// Solo se considera salida al abandonar la columna entera, no sus hijos.
		if (event.currentTarget.contains(event.relatedTarget as Node)) {
			return;
		}
		setIsDragOver(false);
	};

	const handleDrop = (event: DragEvent<HTMLElement>) => {
		event.preventDefault();
		setIsDragOver(false);

		// La columna Vencida es de solo lectura: no acepta drops.
		if (column.key === "overdue") {
			return;
		}

		const dataTransfer = event.dataTransfer;
		const taskId = dataTransfer?.getData(DRAG_TASK_ID_TYPE);
		const fromStatus = dataTransfer?.getData(DRAG_TASK_STATUS_TYPE);
		if (!taskId || !isTaskStatusKey(fromStatus)) {
			return;
		}
		// El no-op de soltar en la misma columna lo resuelve el hook.
		void onMoveTask(taskId, fromStatus, column.key);
	};

	return (
		<section
			aria-label={`Columna ${column.label}`}
			data-testid="kanban-column"
			data-column-key={column.key}
			data-drop-column={column.key}
			data-empty={isEmpty ? "true" : undefined}
			data-drag-over={isDragOver ? "true" : undefined}
			onDragOver={handleDragOver}
			onDragLeave={handleDragLeave}
			onDrop={handleDrop}
			className={`flex ${isDroppableEmpty ? "min-h-52" : "min-h-40"} flex-col gap-2.5 rounded-xl border border-worklyst-border bg-worklyst-surface p-2.5 shadow-xs transition-[background-color,border-color,box-shadow] duration-150 data-[drag-over=true]:border-primary-300 data-[drag-over=true]:bg-primary-50/70 data-[drag-over=true]:ring-2 data-[drag-over=true]:ring-inset data-[drag-over=true]:ring-primary-400/40`}
		>
			{/* Header de la columna */}
			<header className="flex items-center justify-between gap-2 border-b border-worklyst-border/60 px-1 pb-2">
				<div className="flex min-w-0 items-center gap-2">
					<span
						aria-hidden="true"
						className="size-2 shrink-0 rounded-full"
						style={{ backgroundColor: column.color }}
					/>
					<h2 className="truncate text-xs font-semibold text-worklyst-text">
						{column.label}
					</h2>
				</div>
				<span
					data-testid="column-count"
					className="flex h-5 min-w-5 items-center justify-center rounded-full bg-worklyst-tiza-bg px-1.5 text-[11px] font-semibold text-worklyst-text-sub tabular-nums"
				>
					{column.tasks.length}
				</span>
			</header>

			{/* Lista de tarjetas */}
			<div className="flex flex-1 flex-col gap-2">
				{column.tasks.length === 0 ? (
					<div
						data-testid="column-empty-state"
						className={`flex min-h-16 flex-1 items-center justify-center rounded-lg px-3 py-3 text-center text-xs text-worklyst-text-sub ${
							column.key === "overdue"
								? ""
								: "border border-dashed border-worklyst-border"
						}`}
					>
						{column.key === "overdue"
							? "Sin tareas vencidas"
							: "Suelta una tarea aquí"}
					</div>
				) : (
					<AnimatePresence initial={false}>
						{column.tasks.map((task) => (
							<TaskCard
								key={task.id}
								task={task}
								columnColor={column.color}
								canDrag={true}
								onOpenDetails={onOpenDetails}
								onMoveTask={onMoveTask}
							/>
						))}
					</AnimatePresence>
				)}
			</div>
		</section>
	);
}
