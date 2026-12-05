/** Columna del tablero Kanban: header, tarjetas y botón de crear. */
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
	const isFormActive = activeFormColumn === column.key;
	const [isDragOver, setIsDragOver] = useState(false);

	const handleDragOver = (event: DragEvent<HTMLElement>) => {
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
			data-drag-over={isDragOver ? "true" : undefined}
			onDragOver={handleDragOver}
			onDragLeave={handleDragLeave}
			onDrop={handleDrop}
			className="flex min-h-40 flex-col gap-3 rounded-lg bg-worklyst-tiza-bg p-3 transition-[background-color,box-shadow] duration-150 data-[drag-over=true]:bg-primary-50 data-[drag-over=true]:ring-2 data-[drag-over=true]:ring-inset data-[drag-over=true]:ring-primary-400/40"
		>
			{/* Header de la columna */}
			<header className="flex items-center gap-2">
				<h2 className="flex items-center gap-2 text-xs font-bold tracking-wide text-worklyst-text uppercase">
					<span
						aria-hidden="true"
						className="size-2 rounded-full"
						style={{ backgroundColor: column.color }}
					/>
					{column.label}
				</h2>
				<span
					data-testid="column-count"
					className="flex size-5 items-center justify-center rounded-full bg-worklyst-border text-[10px] font-bold text-worklyst-text-sub"
				>
					{column.tasks.length}
				</span>
			</header>

			{/* Lista de tarjetas */}
			<div className="flex flex-col gap-2">
				<AnimatePresence initial={false}>
					{column.tasks.map((task) => (
						<TaskCard
							key={task.id}
							task={task}
							columnColor={column.color}
							canDrag={true}
							onMoveTask={onMoveTask}
						/>
					))}
				</AnimatePresence>

				{/* Form inline de creación */}
				{isFormActive && (
					<TaskInlineForm
						columnKey={column.key}
						onSubmit={(title) => onSubmitTask(column.key, title)}
						onCancel={onCancelCreate}
					/>
				)}

				{/* Botón de agregar tarea al final */}
				{!isFormActive && (
					<button
						type="button"
						data-testid="add-task-button"
						onClick={() => onCreateTask(column.key)}
						className="w-full rounded-lg border-2 border-dashed border-worklyst-border bg-worklyst-surface/50 px-3 py-2.5 text-xs font-medium text-worklyst-text-sub transition-colors hover:border-primary-400 hover:text-primary-600"
					>
						+ Agregar tarea
					</button>
				)}
			</div>
		</section>
	);
}
