/** Funciones puras de traducción del contrato de tareas al modelo de UI. */
import type {
	BackendProjectDetail,
	BackendTask,
	KanbanColumn,
	ProjectDetail,
	Task,
	TaskStatusKey,
} from "#/lib/tasks/types";

/** Mapeo del label del backend a la key de columna (con variantes defensivas). */
const STATUS_KEY_MAP: Record<string, TaskStatusKey> = {
	Pendiente: "pending",
	"En Progreso": "in_progress",
	Completada: "completed",
	Vencida: "overdue",
	// Fallback para variantes en minúsculas u otros formatos del backend.
	pendiente: "pending",
	en_progreso: "in_progress",
	"en progreso": "in_progress",
	completada: "completed",
	vencida: "overdue",
};

/** Traduce el label del estado a la key de columna; desconocidos van a Pendiente. */
export function mapStatusKey(label: string): TaskStatusKey {
	return STATUS_KEY_MAP[label] ?? "pending";
}

/** Mapeo inverso: key de columna al label canónico que espera el backend. */
export const STATUS_KEY_TO_LABEL: Record<TaskStatusKey, string> = {
	pending: "Pendiente",
	in_progress: "En Progreso",
	completed: "Completada",
	overdue: "Vencida",
};

/** Traduce una tarea del contrato al modelo de UI. */
export function mapBackendTask(raw: BackendTask): Task {
	const isOverdue = raw.estado === "Vencida" || raw.estado === "vencida";
	return {
		id: raw.id,
		projectId: raw.proyecto_id,
		title: raw.titulo,
		description: raw.descripcion,
		statusLabel: raw.estado,
		statusKey: mapStatusKey(raw.estado),
		statusColor: raw.color_estado ?? null,
		assignedTo: raw.asignado_a,
		assignedToName: raw.asignado_a_nombre ?? null,
		dueDate: raw.fecha_limite,
		createdAt: raw.creado_en,
		isOverdue,
	};
}

/** Traduce el detalle del proyecto del contrato al modelo de UI. */
export function mapBackendProjectDetail(
	raw: BackendProjectDetail,
): ProjectDetail {
	return {
		id: raw.id,
		nombre: raw.nombre,
		descripcion: raw.descripcion,
		estado: raw.estado,
		creadorId: raw.creadorId,
		creadoEn: raw.creadoEn,
		actualizadoEn: raw.actualizadoEn,
		miembros: raw.miembros,
		totalTareas: raw.totalTareas,
		tareasCompletadas: raw.tareasCompletadas,
	};
}

/** Colores de referencia por columna cuando la tarea no trae `color_estado`. */
export const DEFAULT_STATUS_COLORS: Record<TaskStatusKey, string> = {
	pending: "#94A3B8",
	in_progress: "#3B82F6",
	completed: "#22C55E",
	overdue: "#EF4444",
};

/**
 * Agrupa las tareas en las 4 columnas del tablero, siempre en el mismo orden
 * y con arrays vacíos para los estados sin tareas.
 */
export function buildKanbanColumns(tasks: Task[]): KanbanColumn[] {
	const columns: KanbanColumn[] = [
		{
			key: "pending",
			label: "Pendiente",
			color: DEFAULT_STATUS_COLORS.pending,
			tasks: [],
		},
		{
			key: "in_progress",
			label: "En Progreso",
			color: DEFAULT_STATUS_COLORS.in_progress,
			tasks: [],
		},
		{
			key: "completed",
			label: "Completada",
			color: DEFAULT_STATUS_COLORS.completed,
			tasks: [],
		},
		{
			key: "overdue",
			label: "Vencida",
			color: DEFAULT_STATUS_COLORS.overdue,
			tasks: [],
		},
	];

	const columnMap = new Map(columns.map((column) => [column.key, column]));

	for (const task of tasks) {
		columnMap.get(task.statusKey)?.tasks.push(task);
	}

	// Ordenar cada columna por createdAt DESC (más recientes primero).
	for (const column of columns) {
		column.tasks.sort(
			(a, b) =>
				new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
		);
	}

	return columns;
}

/** Progreso del tablero derivado de las tareas actuales (incluye las optimistas). */
export interface TaskBoardProgress {
	completed: number;
	total: number;
	percent: number;
}

/**
 * Calcula el progreso en vivo del tablero: total = tareas actuales y
 * completadas = las que están en la columna "Completada". Se deriva del
 * array vivo del hook para que crear/mover tareas se refleje al instante
 * (y revierta solo si el backend falla).
 */
export function computeTaskProgress(tasks: Task[]): TaskBoardProgress {
	const total = tasks.length;
	const completed = tasks.filter(
		(task) => task.statusKey === "completed",
	).length;
	const percent = total > 0 ? Math.round((completed / total) * 100) : 0;
	return { completed, total, percent };
}
