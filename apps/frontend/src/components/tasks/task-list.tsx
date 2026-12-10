/** Vista "Lista" de tareas: filas agrupadas por estado dentro de un panel. */
import { Circle, CircleAlert, CircleCheck, Contrast } from "lucide-react";
import type { ComponentType } from "react";

import { Avatar } from "#/components/common/avatar";
import type { KanbanColumn, Task, TaskStatusKey } from "#/lib/tasks/types";

interface TaskListProps {
	columns: KanbanColumn[];
}

interface StatusVisual {
	Icon: ComponentType<{ className?: string; strokeWidth?: number }>;
	colorClass: string;
}

/** Icono y color por estado del tablero (mismo orden que las columnas). */
const STATUS_VISUALS: Record<TaskStatusKey, StatusVisual> = {
	pending: { Icon: Circle, colorClass: "text-slate-400" },
	in_progress: { Icon: Contrast, colorClass: "text-primary-500" },
	completed: { Icon: CircleCheck, colorClass: "text-emerald-500" },
	overdue: { Icon: CircleAlert, colorClass: "text-red-500" },
};

/** Fila de una tarea dentro de la vista de lista. */
function TaskListRow({ task }: { task: Task }) {
	return (
		<div
			data-testid="task-list-row"
			data-status={task.statusKey}
			className="grid grid-cols-1 gap-1 border-b border-worklyst-border/60 px-3.5 py-2 transition-colors hover:bg-worklyst-tiza/75 md:grid-cols-[minmax(0,2.2fr)_minmax(0,3fr)_minmax(0,1.2fr)] md:items-center md:gap-3"
		>
			{/* Tarea */}
			<p className="truncate text-sm font-medium text-worklyst-text">
				{task.title}
			</p>

			{/* Descripción */}
			{task.description ? (
				<p className="line-clamp-1 text-xs text-worklyst-text-sub">
					{task.description}
				</p>
			) : (
				<p className="text-xs text-worklyst-text-sub/60">—</p>
			)}

			{/* Asignado */}
			{task.assignedToName ? (
				<div className="flex min-w-0 items-center gap-1.5">
					<Avatar name={task.assignedToName} size="sm" />
					<span className="truncate text-xs font-medium text-worklyst-text">
						{task.assignedToName}
					</span>
				</div>
			) : (
				<span className="text-xs text-worklyst-text-sub/60">Sin asignar</span>
			)}
		</div>
	);
}

export function TaskList({ columns }: TaskListProps) {
	return (
		<div
			data-testid="task-list"
			className="overflow-hidden rounded-xl border border-worklyst-border bg-worklyst-surface shadow-xs [&>section:last-child>div:last-child]:border-b-0"
		>
			{/* Header de la tabla */}
			<div className="hidden items-center border-b border-worklyst-border bg-worklyst-tiza/70 px-3.5 py-2 md:grid md:grid-cols-[minmax(0,2.2fr)_minmax(0,3fr)_minmax(0,1.2fr)] md:gap-3">
				<span className="text-xs font-medium text-worklyst-text-sub">
					Tarea
				</span>
				<span className="text-xs font-medium text-worklyst-text-sub">
					Descripción
				</span>
				<span className="text-xs font-medium text-worklyst-text-sub">
					Asignado
				</span>
			</div>

			{/* Secciones por estado */}
			{columns.map((column) => {
				const { Icon, colorClass } = STATUS_VISUALS[column.key];

				return (
					<section
						key={column.key}
						aria-label={`Sección ${column.label}`}
						data-testid="task-list-section"
						data-status={column.key}
					>
						<header className="flex items-center gap-2 border-b border-worklyst-border/60 bg-worklyst-tiza/40 px-3.5 py-1.5">
							<Icon
								aria-hidden="true"
								className={`size-3.5 shrink-0 ${colorClass}`}
								strokeWidth={1.75}
							/>
							<h3 className="text-xs font-semibold text-worklyst-text">
								{column.label}
							</h3>
							<span
								data-testid="task-list-count"
								className="text-xs font-medium text-worklyst-text-sub tabular-nums"
							>
								· {column.tasks.length}
							</span>
						</header>

						{column.tasks.map((task) => (
							<TaskListRow key={task.id} task={task} />
						))}
					</section>
				);
			})}
		</div>
	);
}
