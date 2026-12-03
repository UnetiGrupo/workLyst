/** Columna del tablero Kanban: header, form inline de creación y tarjetas. */
import { Lock } from "lucide-react";
import { AnimatePresence } from "motion/react";
import { type DragEvent, useState } from "react";

import { TaskCard } from "#/components/tasks/task-card";
import { TaskInlineForm } from "#/components/tasks/task-inline-form";
import {
	DRAG_TASK_ID_TYPE,
	DRAG_TASK_STATUS_TYPE,
	isTaskStatusKey,
} from "#/lib/tasks/dnd";
import type {
	KanbanColumn as KanbanColumnModel,
	TaskStatusKey,
} from "#/lib/tasks/types";

interface KanbanColumnProps {
	column: KanbanColumnModel;
	/** Columna con el form de creación abierto, si lo hay. */
	activeFormColumn: TaskStatusKey | null;
	onCreateTask: (columnKey: TaskStatusKey) => void;
	onSubmitTask: (columnKey: TaskStatusKey, title: string) => Promise<void>;
	onCancelCreate: () => void;
	/** Mover una tarea a esta u otra columna; lógica en el hook. */
	onMoveTask: (
		taskId: string,
		fromStatus: TaskStatusKey,
		toStatus: TaskStatusKey,
	) => Promise<void>;
}

export function KanbanColumn({
	column,
	activeFormColumn,
	onCreateTask,
	onSubmitTask,
	onCancelCreate,
	onMoveTask,
}: KanbanColumnProps) {
	// La columna Vencida es de solo lectura: nunca acepta drops.
	const isDropTarget = column.key !== "overdue";
	const isOverdue = column.key === "overdue";
	const isFormActive = activeFormColumn === column.key;
	const [isDragOver, setIsDragOver] = useState(false);

	const handleDragOver = (event: DragEvent<HTMLElement>) => {
		if (!isDropTarget) {
			// Sin `preventDefault` el navegador marca el drop como no permitido.
			return;
		}
		event.preventDefault();
		event.dataTransfer.dropEffect = "move";
		setIsDragOver(true);
	};

	const handleDragLeave = (event: DragEvent<HTMLElement>) => {
		if (!isDropTarget) {
			return;
		}
		// Solo se considera salida al abandonar la columna entera, no sus hijos.
		if (event.currentTarget.contains(event.relatedTarget as Node)) {
			return;
		}
		setIsDragOver(false);
	};

	const handleDrop = (event: DragEvent<HTMLElement>) => {
		if (!isDropTarget) {
			return;
		}
		event.preventDefault();
		setIsDragOver(false);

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
			data-drop-column={isDropTarget ? column.key : undefined}
			data-drag-over={isDragOver ? "true" : undefined}
			onDragOver={handleDragOver}
			onDragLeave={handleDragLeave}
			onDrop={handleDrop}
			className="flex min-h-40 flex-col gap-3 rounded-lg bg-worklyst-tiza-bg p-3 transition-[background-color,box-shadow] duration-150 data-[drag-over=true]:bg-primary-50 data-[drag-over=true]:ring-2 data-[drag-over=true]:ring-inset data-[drag-over=true]:ring-primary-400/40"
		>
			<header className="flex items-center justify-between gap-2">
				<h2 className="flex items-center gap-2 text-xs font-bold tracking-wide text-worklyst-text uppercase">
					<span
						aria-hidden="true"
						className="size-2 rounded-full"
						style={{ backgroundColor: column.color }}
					/>
					{column.label}
				</h2>

				<div className="flex items-center gap-1.5">
					<span
						data-testid="column-count"
						className="flex size-5 items-center justify-center rounded-full bg-worklyst-surface text-[10px] font-bold text-worklyst-text-sub"
					>
						{column.tasks.length}
					</span>

					{isOverdue ? (
						// La columna Vencida se completa automáticamente: es de solo lectura.
						<span
							data-testid="overdue-readonly"
							title="Se asigna automáticamente al vencer la fecha límite"
							className="flex items-center gap-1 rounded-full border border-worklyst-border bg-worklyst-surface px-2 py-0.5 text-[10px] font-semibold text-worklyst-text-sub"
						>
							<Lock className="size-2.5" strokeWidth={1.5} />
							Auto
						</span>
					) : (
						!isFormActive && (
							<button
								type="button"
								data-testid="add-task-button"
								onClick={() => onCreateTask(column.key)}
								className="rounded px-1.5 py-0.5 text-[11px] font-semibold text-primary-600 transition-colors hover:text-primary-700"
							>
								+ Agregar tarea
							</button>
						)
					)}
				</div>
			</header>

			<div className="flex flex-col gap-2">
				{isFormActive && (
					<TaskInlineForm
						columnKey={column.key}
						onSubmit={(title) => onSubmitTask(column.key, title)}
						onCancel={onCancelCreate}
					/>
				)}

				<AnimatePresence initial={false}>
					{column.tasks.map((task) => (
						<TaskCard
							key={task.id}
							task={task}
							columnColor={column.color}
							canDrag={!isOverdue}
							onMoveTask={onMoveTask}
						/>
					))}
				</AnimatePresence>

				{!isFormActive && column.tasks.length === 0 && (
					<div className="flex flex-col items-center gap-2 rounded-lg border border-dashed border-worklyst-border px-3 py-6 text-center">
						<p className="text-[11px] font-medium text-worklyst-text-sub">
							Sin tareas
						</p>
						{!isOverdue && (
							<button
								type="button"
								data-testid="create-task-cta"
								onClick={() => onCreateTask(column.key)}
								className="text-[11px] font-semibold text-primary-600 transition-colors hover:text-primary-700"
							>
								+ Crear tarea
							</button>
						)}
					</div>
				)}
			</div>
		</section>
	);
}
