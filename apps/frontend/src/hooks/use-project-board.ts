/** Hook de orquestación del tablero: carga paralela de detalle y tareas. */
import {
	type Dispatch,
	type SetStateAction,
	useCallback,
	useEffect,
	useRef,
	useState,
} from "react";

import { subscribeAgentDataChanged } from "#/lib/agent/agent-data-events";
import { type TasksService, tasksService, toTasksError } from "#/lib/tasks/api";
import { buildKanbanColumns, STATUS_KEY_TO_LABEL } from "#/lib/tasks/mappers";
import {
	type TaskEditorDraft,
	toUpdateTaskInput,
} from "#/lib/tasks/task-editor";
import type {
	KanbanColumn,
	ProjectDetail,
	Task,
	TaskStatusKey,
	TaskUpdateFeedback,
	UpdateTaskInput,
} from "#/lib/tasks/types";

export type BoardStatus = "loading" | "ready" | "error";

/** Aviso efímero del tablero (por ahora solo de error). */
export interface BoardToast {
	message: string;
	type: "error";
}

export interface UseProjectBoardResult {
	boardStatus: BoardStatus;
	boardError: string | null;
	project: ProjectDetail | null;
	tasks: Task[];
	columns: KanbanColumn[];
	reload: () => Promise<void>;
	setTasks: Dispatch<SetStateAction<Task[]>>;
	/** Columna con el inline form de creación abierto, si lo hay. */
	activeFormColumn: TaskStatusKey | null;
	openCreateForm: (columnKey: TaskStatusKey) => void;
	closeCreateForm: () => void;
	/** Crea la tarea con UI optimista; lanza si el backend falla. */
	createTask: (
		columnKey: TaskStatusKey,
		title: string,
		description?: string,
		assignedTo?: string,
	) => Promise<void>;
	/** Actualiza los campos editables de una tarea existente. */
	updateTask: (taskId: string, draft: TaskEditorDraft) => Promise<void>;
	taskUpdateFeedback: TaskUpdateFeedback | null;
	clearTaskUpdateFeedback: () => void;
	/**
	 * Mover una tarea a otra columna con UI optimista: actualiza al instante,
	 * revierte y avisa con un toast si el backend falla.
	 */
	moveTask: (
		taskId: string,
		fromStatus: TaskStatusKey,
		toStatus: TaskStatusKey,
	) => Promise<void>;
	toast: BoardToast | null;
	dismissToast: () => void;
}

const TOAST_DURATION_MS = 3000;
const CREATE_ERROR_MESSAGE = "No se pudo crear la tarea";
const MOVE_ERROR_MESSAGE = "No se pudo mover la tarea";

function resolveAssigneeName(
	assignedTo: string | null,
	currentName: string | null,
	members: ProjectDetail["miembros"] | undefined,
): string | null {
	if (!assignedTo) {
		return null;
	}
	if (currentName) {
		return currentName;
	}
	return members?.find((member) => member.id === assignedTo)?.nombre ?? null;
}

export function useProjectBoard(
	projectId: string,
	service: TasksService = tasksService,
): UseProjectBoardResult {
	const [project, setProject] = useState<ProjectDetail | null>(null);
	const [tasks, setTasks] = useState<Task[]>([]);
	const [boardStatus, setBoardStatus] = useState<BoardStatus>("loading");
	const [boardError, setBoardError] = useState<string | null>(null);
	const [activeFormColumn, setActiveFormColumn] =
		useState<TaskStatusKey | null>(null);
	const [toast, setToast] = useState<BoardToast | null>(null);
	const [taskUpdateFeedback, setTaskUpdateFeedback] =
		useState<TaskUpdateFeedback | null>(null);

	// Contador de peticiones: solo la última puede escribir el estado.
	const requestIdRef = useRef(0);
	// Evita recargar al remontar en StrictMode para el mismo proyecto.
	const loadedProjectRef = useRef<string | null>(null);
	// ids únicos para las tarjetas optimistas temporales.
	const tempIdRef = useRef(0);
	const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
	// Referencia más reciente de las tareas (para los movimientos optimistas).
	const tasksRef = useRef<Task[]>([]);
	tasksRef.current = tasks;
	const projectRef = useRef<ProjectDetail | null>(null);
	projectRef.current = project;

	const reload = useCallback(async () => {
		const requestId = requestIdRef.current + 1;
		requestIdRef.current = requestId;
		setBoardStatus("loading");
		setBoardError(null);

		try {
			const [projectData, tasksData] = await Promise.all([
				service.getProjectDetail(projectId),
				service.listTasks(projectId),
			]);

			if (requestId !== requestIdRef.current) {
				return;
			}

			setProject(projectData);
			setTasks(tasksData);
			setBoardStatus("ready");
		} catch (error) {
			if (requestId !== requestIdRef.current) {
				return;
			}
			setBoardError(toTasksError(error).message);
			setBoardStatus("error");
		}
	}, [projectId, service]);

	useEffect(() => {
		if (loadedProjectRef.current === projectId) {
			return;
		}
		loadedProjectRef.current = projectId;
		void reload();
	}, [reload, projectId]);

	// El agente modificó tareas o proyectos: se recarga el tablero.
	useEffect(() => subscribeAgentDataChanged(() => void reload()), [reload]);

	// Al desmontar se limpia el temporizador del toast pendiente.
	useEffect(() => {
		return () => {
			if (toastTimerRef.current) {
				clearTimeout(toastTimerRef.current);
			}
		};
	}, []);

	const showToast = useCallback((message: string) => {
		if (toastTimerRef.current) {
			clearTimeout(toastTimerRef.current);
		}
		setToast({ message, type: "error" });
		toastTimerRef.current = setTimeout(() => setToast(null), TOAST_DURATION_MS);
	}, []);

	const dismissToast = useCallback(() => {
		if (toastTimerRef.current) {
			clearTimeout(toastTimerRef.current);
			toastTimerRef.current = null;
		}
		setToast(null);
	}, []);

	const openCreateForm = useCallback((columnKey: TaskStatusKey) => {
		// La columna Vencida se completa automáticamente: no admite creación.
		if (columnKey === "overdue") {
			return;
		}
		setActiveFormColumn(columnKey);
	}, []);

	const closeCreateForm = useCallback(() => {
		setActiveFormColumn(null);
	}, []);

	const createTask = useCallback(
		async (
			columnKey: TaskStatusKey,
			title: string,
			description?: string,
			assignedTo?: string,
		): Promise<void> => {
			if (columnKey === "overdue") {
				return;
			}

			// Optimista: la tarjeta aparece al instante en la columna destino.
			const tempId = `temp-${Date.now()}-${tempIdRef.current++}`;
			const statusLabel = STATUS_KEY_TO_LABEL[columnKey];
			const normalizedAssignee = assignedTo || null;
			const tempTask: Task = {
				id: tempId,
				projectId,
				title,
				description: description || null,
				statusLabel,
				statusKey: columnKey,
				statusColor: null,
				assignedTo: normalizedAssignee,
				assignedToName: resolveAssigneeName(
					normalizedAssignee,
					null,
					projectRef.current?.miembros,
				),
				dueDate: null,
				createdAt: new Date().toISOString(),
				isOptimistic: true,
			};
			setTasks((prev) => [tempTask, ...prev]);

			try {
				// Crear: el backend siempre la deja en "Pendiente".
				let task = await service.createTask(
					projectId,
					title,
					description,
					assignedTo,
				);

				// Si se creó en otra columna, se mueve al estado elegido.
				if (columnKey !== "pending") {
					task = await service.updateTaskStatus(task.id, columnKey);
				}

				// Confirmación: la tarjeta temporal se sustituye por la real.
				const confirmedTask: Task = {
					...task,
					assignedToName: resolveAssigneeName(
						task.assignedTo,
						task.assignedToName,
						projectRef.current?.miembros,
					),
				};
				setTasks((prev) =>
					prev.map((t) => (t.id === tempId ? confirmedTask : t)),
				);
			} catch (error) {
				// Rollback: la tarjeta optimista desaparece y se avisa con un toast.
				setTasks((prev) => prev.filter((t) => t.id !== tempId));
				showToast(CREATE_ERROR_MESSAGE);
				throw error;
			}
		},
		[projectId, service, showToast],
	);

	const clearTaskUpdateFeedback = useCallback(() => {
		setTaskUpdateFeedback(null);
	}, []);

	const updateTask = useCallback(
		async (taskId: string, draft: TaskEditorDraft): Promise<void> => {
			setTaskUpdateFeedback({
				taskId,
				status: "pending",
				message: null,
			});
			const currentTask = tasksRef.current.find((task) => task.id === taskId);
			if (!currentTask) {
				setTaskUpdateFeedback({
					taskId,
					status: "error",
					message: "No encontramos esta tarea en el proyecto.",
				});
				return;
			}

			try {
				const values: UpdateTaskInput = toUpdateTaskInput(draft);
				const updated = await service.updateTask(taskId, values);
				const confirmedTask: Task = {
					...updated,
					assignedToName: resolveAssigneeName(
						updated.assignedTo,
						updated.assignedToName,
						projectRef.current?.miembros,
					),
					statusColor: updated.statusColor ?? currentTask.statusColor,
				};

				setTasks((previous) =>
					previous.map((task) => (task.id === taskId ? confirmedTask : task)),
				);
				setTaskUpdateFeedback({
					taskId,
					status: "success",
					message: "Cambios guardados.",
				});
			} catch (error) {
				setTaskUpdateFeedback({
					taskId,
					status: "error",
					message:
						error instanceof Error
							? error.message
							: "No pudimos guardar los cambios. Inténtalo de nuevo.",
				});
			}
		},
		[service],
	);

	const moveTask = useCallback(
		async (
			taskId: string,
			fromStatus: TaskStatusKey,
			toStatus: TaskStatusKey,
		): Promise<void> => {
			// No-op: misma columna de origen y destino, o drop en Vencida.
			if (fromStatus === toStatus || toStatus === "overdue") {
				return;
			}

			// Snapshot previo al movimiento (para el rollback) tomado del ref,
			// porque el updater de `setTasks` no corre de forma síncrona.
			const snapshot = tasksRef.current.find((task) => task.id === taskId);
			if (!snapshot) {
				return;
			}

			// Optimista: la tarjeta cambia de columna al instante.
			setTasks((prev) =>
				prev.map((task) =>
					task.id === taskId
						? {
								...task,
								statusLabel: STATUS_KEY_TO_LABEL[toStatus],
								statusKey: toStatus,
							}
						: task,
				),
			);

			try {
				const updated = await service.updateTaskStatus(taskId, toStatus);
				setTasks((prev) =>
					prev.map((task) => {
						if (task.id !== taskId) {
							return task;
						}
						const preservedName =
							updated.assignedTo === task.assignedTo
								? task.assignedToName
								: null;
						return {
							...updated,
							assignedToName: resolveAssigneeName(
								updated.assignedTo,
								updated.assignedToName ?? preservedName,
								projectRef.current?.miembros,
							),
							statusColor: updated.statusColor ?? task.statusColor,
						};
					}),
				);
			} catch {
				// Rollback a la columna de origen y toast de error.
				setTasks((prev) =>
					prev.map((task) => (task.id === taskId ? snapshot : task)),
				);
				showToast(MOVE_ERROR_MESSAGE);
			}
		},
		[service, showToast],
	);

	const columns = buildKanbanColumns(tasks);

	return {
		boardStatus,
		boardError,
		project,
		tasks,
		columns,
		reload,
		setTasks,
		activeFormColumn,
		openCreateForm,
		closeCreateForm,
		createTask,
		updateTask,
		taskUpdateFeedback,
		clearTaskUpdateFeedback,
		moveTask,
		toast,
		dismissToast,
	};
}
