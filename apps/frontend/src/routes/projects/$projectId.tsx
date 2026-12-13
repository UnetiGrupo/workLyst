// Vista del tablero Kanban de un proyecto: solo renderiza el estado del hook.
import { createFileRoute, Navigate } from "@tanstack/react-router";
import { ArrowLeft, ClipboardList } from "lucide-react";
import { motion } from "motion/react";
import { useEffect, useState } from "react";

import { AvatarGroup } from "#/components/common/avatar";
import { Button } from "#/components/common/button";
import { KanbanColumn } from "#/components/tasks/kanban-column";
import { MobileTaskBoard } from "#/components/tasks/mobile-task-board";
import { TaskDetailPanel } from "#/components/tasks/task-detail-panel";
import { TaskFormModal } from "#/components/tasks/task-form-modal";
import { TaskList } from "#/components/tasks/task-list";
import { useMobileViewport } from "#/hooks/use-mobile-viewport";
import { usePersistedTab } from "#/hooks/use-persisted-tab";
import { useProjectBoard } from "#/hooks/use-project-board";
import { computeTaskProgress } from "#/lib/tasks/mappers";
import type { ProjectDetail, Task } from "#/lib/tasks/types";
import { useActiveProjectStore } from "#/stores/active-project-store";
import { useAuthStore } from "#/stores/auth-store";

export const Route = createFileRoute("/projects/$projectId")({
	component: ProjectBoardView,
});

/** Vista activa del proyecto dentro de la pestaña. */
const PROJECT_VIEWS = ["board", "list"] as const;
type ProjectView = (typeof PROJECT_VIEWS)[number];
const TASKS_VIEW_STORAGE_KEY = "worklyst.tasks.viewMode";

/** Bloque gris de placeholder dentro de un esqueleto. */
function SkeletonLine({ className }: { className: string }) {
	return (
		<div
			className={`animate-pulse rounded-full bg-worklyst-border ${className}`}
		/>
	);
}

/** Encabezado del tablero en estado de carga. */
function BoardHeaderSkeleton() {
	return (
		<div aria-busy="true" className="flex flex-col gap-4">
			<SkeletonLine className="h-4 w-40" />
			<SkeletonLine className="h-7 w-72 max-w-full" />
			<div className="flex items-center gap-3">
				<SkeletonLine className="h-1.5 w-32 rounded-full" />
				<SkeletonLine className="h-3 w-24" />
				<SkeletonLine className="h-3 w-20" />
			</div>
		</div>
	);
}

/** Grid de columnas en estado de carga: misma silueta que el tablero real. */
function BoardSkeleton() {
	const skeletonKeys = ["a", "b", "c", "d"];
	return (
		<div className="mt-6 grid grid-cols-1 items-start gap-4 lg:grid-cols-4">
			{skeletonKeys.map((key) => (
				<div
					key={key}
					className="flex flex-col gap-2.5 rounded-xl border border-worklyst-border bg-worklyst-surface p-2.5 shadow-xs"
				>
					<SkeletonLine className="h-4 w-24" />
					<div className="rounded-lg border border-worklyst-border/80 bg-worklyst-tiza/70 p-3">
						<SkeletonLine className="h-3.5 w-3/4" />
						<div className="mt-3 flex items-center gap-2">
							<SkeletonLine className="size-6 rounded-full" />
							<SkeletonLine className="h-3 w-20" />
						</div>
					</div>
					<div className="rounded-lg border border-worklyst-border/80 bg-worklyst-tiza/70 p-3">
						<SkeletonLine className="h-3.5 w-2/3" />
						<div className="mt-3 flex items-center gap-2">
							<SkeletonLine className="size-6 rounded-full" />
							<SkeletonLine className="h-3 w-16" />
						</div>
					</div>
				</div>
			))}
		</div>
	);
}

/** Estado de error del tablero, con botón para volver al listado. */
function BoardError({ message }: { message: string | null }) {
	return (
		<div
			role="alert"
			className="anim-fade-up flex flex-col items-center gap-3 rounded-lg border border-red-200 bg-red-50 px-6 py-10 text-center"
		>
			<p className="text-sm font-medium text-red-600">
				{message ?? "No pudimos cargar el tablero."}
			</p>
			<Button variant="brand" href="/projects">
				<ArrowLeft className="size-4" />
				Volver a proyectos
			</Button>
		</div>
	);
}

/** Descripción colapsada con toggle "Ver más" / "Ver menos". */
function ProjectDescription({ text }: { text: string }) {
	const [expanded, setExpanded] = useState(false);

	return (
		<div className="flex flex-col gap-1">
			<p
				className={`max-w-2xl text-sm font-normal text-worklyst-text-sub ${
					expanded ? "" : "line-clamp-1"
				}`}
			>
				{text}
			</p>
			<button
				type="button"
				onClick={() => setExpanded((prev) => !prev)}
				className="w-fit text-xs font-semibold text-primary-600 transition-colors hover:text-primary-700"
			>
				{expanded ? "Ver menos" : "Ver más"}
			</button>
		</div>
	);
}

/** Encabezado con la información del proyecto y su progreso. */
function BoardHeader({
	project,
	tasks,
	onNewTask,
	activeView,
	onChangeView,
}: {
	project: ProjectDetail;
	tasks: Task[];
	onNewTask: () => void;
	activeView: ProjectView;
	onChangeView: (view: ProjectView) => void;
}) {
	const { completed, total, percent } = computeTaskProgress(tasks);

	const statusLabel = project.estado === "active" ? "Activo" : "Finalizado";
	const statusBadgeClass =
		project.estado === "active"
			? "border-primary-200 bg-primary-50 text-primary-700"
			: "border-emerald-200 bg-emerald-50 text-emerald-700";
	const statusDotClass =
		project.estado === "active" ? "bg-primary-500" : "bg-emerald-500";

	// Resolver el nombre del creador buscando en los miembros por id o email.
	const creator = project.miembros.find(
		(m) => m.id === project.creadorId || m.email === project.creadorId,
	);
	const creatorName = creator?.nombre ?? project.creadorId;

	const memberNames = project.miembros.map((m) => m.nombre);

	return (
		<header className="anim-fade-up flex flex-col gap-3">
			<div className="flex flex-col gap-3 md:flex-row md:flex-wrap md:items-center md:justify-between">
				<div className="flex min-w-0 flex-wrap items-center gap-3">
					<h1 className="min-w-0 break-words text-2xl font-bold tracking-tight text-worklyst-text">
						{project.nombre}
					</h1>
					<span
						data-testid="project-status-badge"
						className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${statusBadgeClass}`}
					>
						<span
							aria-hidden="true"
							className={`size-1.5 rounded-full ${statusDotClass}`}
						/>
						{statusLabel}
					</span>
				</div>
				<Button
					className="h-10 w-full bg-primary-600 hover:bg-primary-700 md:w-auto"
					onClick={onNewTask}
				>
					Nueva Tarea
				</Button>
			</div>

			<div className="flex flex-wrap items-center gap-4">
				{memberNames.length > 0 && (
					<div className="flex items-center gap-2">
						<AvatarGroup
							names={memberNames}
							max={5}
							size="sm"
							highlightName={creatorName}
						/>
						<span className="text-xs font-medium text-worklyst-text-sub">
							{memberNames.length}{" "}
							{memberNames.length === 1 ? "miembro" : "miembros"}
						</span>
					</div>
				)}

				{memberNames.length > 0 && (
					<span className="h-4 w-px bg-worklyst-border" aria-hidden="true" />
				)}

				<div className="flex min-w-0 flex-1 items-center gap-2 md:flex-none">
					<span
						role="progressbar"
						aria-valuenow={percent}
						aria-valuemin={0}
						aria-valuemax={100}
						className="h-1.5 min-w-0 flex-1 overflow-hidden rounded-full bg-worklyst-border md:w-32 md:flex-none"
					>
						<span
							className="block h-full rounded-full bg-primary-500 transition-[width] duration-300"
							style={{ width: `${percent}%` }}
						/>
					</span>
					<span
						data-testid="board-progress"
						className="shrink-0 text-xs font-medium text-worklyst-text-sub"
					>
						{completed} de {total} Tareas · {percent}%
					</span>
				</div>
			</div>

			{project.descripcion && <ProjectDescription text={project.descripcion} />}

			<div
				role="tablist"
				aria-label="Vista de tareas"
				className="flex w-full items-center gap-1 border-b border-worklyst-border md:w-auto"
			>
				<button
					type="button"
					role="tab"
					aria-selected={activeView === "board"}
					onClick={() => onChangeView("board")}
					className={`relative flex-1 px-3 py-2 text-xs transition-colors md:flex-none ${
						activeView === "board"
							? "font-semibold text-primary-600"
							: "font-medium text-worklyst-text-sub hover:text-worklyst-text"
					}`}
				>
					Tablero
					{activeView === "board" && (
						<motion.span
							layoutId="tasks-view-tab"
							transition={{ type: "spring", stiffness: 500, damping: 35 }}
							className="absolute right-0 bottom-0 left-0 h-0.5 bg-primary-500"
						/>
					)}
				</button>
				<button
					type="button"
					role="tab"
					aria-selected={activeView === "list"}
					onClick={() => onChangeView("list")}
					className={`relative flex-1 px-3 py-2 text-xs transition-colors md:flex-none ${
						activeView === "list"
							? "font-semibold text-primary-600"
							: "font-medium text-worklyst-text-sub hover:text-worklyst-text"
					}`}
				>
					Lista
					{activeView === "list" && (
						<motion.span
							layoutId="tasks-view-tab"
							transition={{ type: "spring", stiffness: 500, damping: 35 }}
							className="absolute right-0 bottom-0 left-0 h-0.5 bg-primary-500"
						/>
					)}
				</button>
			</div>
		</header>
	);
}

/** Estado vacío cuando no hay tareas en el proyecto. */
function BoardEmptyState({ onNewTask }: { onNewTask: () => void }) {
	return (
		<div className="anim-fade-up mt-12 flex flex-col items-center justify-center gap-4 rounded-lg border-2 border-dashed border-worklyst-border bg-worklyst-tiza px-8 py-16 text-center">
			<div className="flex size-16 items-center justify-center rounded-full bg-primary-100">
				<ClipboardList className="size-8 text-primary-600" />
			</div>
			<div className="flex flex-col gap-2">
				<h3 className="text-lg font-semibold text-worklyst-text">
					No hay tareas todavía
				</h3>
				<p className="text-sm text-worklyst-text-sub">
					Crea tu primera tarea para comenzar a organizar tu proyecto
				</p>
			</div>
			<button
				type="button"
				onClick={onNewTask}
				className="rounded-lg bg-primary-600 px-6 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-primary-700"
			>
				Crear primera tarea
			</button>
		</div>
	);
}

function ProjectBoardView() {
	const isGuest = useAuthStore((state) => state.status === "guest");
	const { projectId } = Route.useParams();
	const {
		boardStatus,
		boardError,
		project,
		tasks,
		columns,
		createTask,
		moveTask,
		updateTask,
		taskUpdateFeedback,
		clearTaskUpdateFeedback,
		toast,
	} = useProjectBoard(projectId);

	const [taskModalOpen, setTaskModalOpen] = useState(false);
	const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null);
	const [taskFormError, setTaskFormError] = useState<string | null>(null);
	const [activeView, setActiveView] = usePersistedTab<ProjectView>(
		TASKS_VIEW_STORAGE_KEY,
		"board",
		PROJECT_VIEWS,
	);
	const isMobile = useMobileViewport();
	const selectedTask = tasks.find((task) => task.id === selectedTaskId) ?? null;
	const selectedTaskSaveFeedback =
		taskUpdateFeedback?.taskId === selectedTaskId ? taskUpdateFeedback : null;

	const openTaskDetails = (task: Task) => {
		clearTaskUpdateFeedback();
		setSelectedTaskId(task.id);
	};

	const closeTaskDetails = () => {
		clearTaskUpdateFeedback();
		setSelectedTaskId(null);
	};

	// La sidebar muestra el nombre del proyecto abierto mientras dure la visita.
	const setActiveProject = useActiveProjectStore(
		(state) => state.setActiveProject,
	);

	useEffect(() => {
		if (!project) return;
		setActiveProject({ id: project.id, nombre: project.nombre });
	}, [project, setActiveProject]);

	// Al salir del detalle se limpia el indicador jerárquico de la sidebar.
	useEffect(() => {
		return () => setActiveProject(null);
	}, [setActiveProject]);

	// El modal de creación nace con la tarea en la columna "Pendiente";
	// si el backend falla el hook muestra el toast tras hacer rollback
	// de la tarjeta optimista.
	const handleNewTask = async (values: {
		titulo: string;
		descripcion: string;
		assignedTo: string | null;
	}) => {
		setTaskFormError(null);
		try {
			await createTask(
				"pending",
				values.titulo,
				values.descripcion || undefined,
				values.assignedTo || undefined,
			);
			setTaskModalOpen(false);
		} catch (error) {
			const errorMessage =
				error instanceof Error ? error.message : "No se pudo crear la tarea";
			setTaskFormError(errorMessage);
		}
	};

	const openTaskModal = () => {
		setTaskFormError(null);
		setTaskModalOpen(true);
	};

	if (isGuest) {
		return <Navigate to="/auth/signin" />;
	}

	return (
		<div className="mx-auto w-full max-w-7xl px-4 py-4 font-display text-worklyst-text md:px-6 lg:px-8">
			{boardStatus === "loading" && <BoardHeaderSkeleton />}

			{boardStatus === "error" && <BoardError message={boardError} />}

			{boardStatus === "ready" && project && (
				<>
					<BoardHeader
						project={project}
						tasks={tasks}
						onNewTask={openTaskModal}
						activeView={activeView}
						onChangeView={setActiveView}
					/>

					{tasks.length === 0 ? (
						<BoardEmptyState onNewTask={openTaskModal} />
					) : activeView === "list" ? (
						<div className="mt-6" data-testid="project-list-view">
							<TaskList columns={columns} />
						</div>
					) : isMobile ? (
						<div className="mt-6 pb-28 md:pb-0">
							<MobileTaskBoard
								tasks={tasks}
								onOpenDetails={openTaskDetails}
								onMoveTask={moveTask}
							/>
						</div>
					) : (
						<div
							data-testid="kanban-board"
							className="mt-6 grid grid-cols-1 items-start gap-4 lg:grid-cols-4"
						>
							{columns.map((column) => (
								<KanbanColumn
									key={column.key}
									column={column}
									onOpenDetails={openTaskDetails}
									onMoveTask={moveTask}
								/>
							))}
						</div>
					)}
				</>
			)}

			{boardStatus === "loading" && <BoardSkeleton />}

			{toast && (
				<div
					role="alert"
					data-testid="board-toast"
					className="anim-fade-up fixed right-4 bottom-4 z-50 rounded-lg bg-red-500 px-4 py-2 text-sm font-semibold text-white shadow-lg"
				>
					{toast.message}
				</div>
			)}

			{project && (
				<TaskDetailPanel
					task={selectedTask}
					projectName={project.nombre}
					members={project.miembros}
					saveFeedback={selectedTaskSaveFeedback}
					onClose={closeTaskDetails}
					onSave={updateTask}
					onClearSaveFeedback={clearTaskUpdateFeedback}
				/>
			)}

			{project && (
				<TaskFormModal
					open={taskModalOpen}
					projectName={project.nombre}
					projectStatus={project.estado === "active" ? "Activo" : "Finalizado"}
					members={project.miembros}
					pending={false}
					error={taskFormError}
					onSubmit={handleNewTask}
					onClose={() => setTaskModalOpen(false)}
				/>
			)}
		</div>
	);
}
