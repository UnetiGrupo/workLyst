// Vista del tablero Kanban de un proyecto: solo renderiza el estado del hook.
import { createFileRoute, Link, Navigate } from "@tanstack/react-router";
import { ArrowLeft, UserRound, Users } from "lucide-react";

import { Button } from "#/components/common/button";
import { HeaderSlot } from "#/components/layout/header";
import { KanbanColumn } from "#/components/tasks/kanban-column";
import { useProjectBoard } from "#/hooks/use-project-board";
import type { ProjectDetail, TaskStatusKey } from "#/lib/tasks/types";
import { useAuthStore } from "#/stores/auth-store";

export const Route = createFileRoute("/projects/$projectId")({
	component: ProjectBoardView,
});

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
		<div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-4">
			{skeletonKeys.map((key) => (
				<div
					key={key}
					className="flex flex-col gap-3 rounded-lg bg-worklyst-tiza-bg p-3"
				>
					<SkeletonLine className="h-4 w-24" />
					<div className="rounded-lg border border-worklyst-border bg-worklyst-surface p-3">
						<SkeletonLine className="h-3.5 w-3/4" />
						<div className="mt-3 flex items-center gap-2">
							<SkeletonLine className="size-6 rounded-full" />
							<SkeletonLine className="h-3 w-20" />
						</div>
					</div>
					<div className="rounded-lg border border-worklyst-border bg-worklyst-surface p-3">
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

/** Encabezado con la información del proyecto y su progreso. */
function BoardHeader({ project }: { project: ProjectDetail }) {
	const completed = project.tareasCompletadas;
	const total = project.totalTareas;
	const percent = total > 0 ? Math.round((completed / total) * 100) : 0;

	const statusLabel = project.estado === "active" ? "Activo" : "Finalizado";
	const statusBadgeClass =
		project.estado === "active"
			? "border-primary-200 bg-primary-50 text-primary-700"
			: "border-emerald-200 bg-emerald-50 text-emerald-700";
	const statusDotClass =
		project.estado === "active" ? "bg-primary-500" : "bg-emerald-500";

	return (
		<header className="anim-fade-up flex flex-col gap-3">
			<div className="flex flex-wrap items-center gap-3">
				<h1 className="text-2xl font-extrabold tracking-tight text-worklyst-text md:text-3xl">
					{project.nombre}
				</h1>
				<span
					data-testid="project-status-badge"
					className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${statusBadgeClass}`}
				>
					<span
						aria-hidden="true"
						className={`size-1.5 rounded-full ${statusDotClass}`}
					/>
					{statusLabel}
				</span>
			</div>

			<div className="flex flex-wrap items-center justify-between gap-3">
				<div className="flex items-center gap-3">
					<span
						data-testid="project-owner"
						className="flex items-center gap-1.5 text-xs font-medium text-worklyst-text-sub"
					>
						<UserRound className="size-3.5" strokeWidth={1.5} />
						{project.creadorId}
					</span>
					<span className="flex items-center gap-1.5 text-xs font-medium text-worklyst-text-sub">
						<Users className="size-3.5" strokeWidth={1.5} />
						{project.miembros.length}{" "}
						{project.miembros.length === 1 ? "miembro" : "miembros"}
					</span>
				</div>
			</div>

			{project.descripcion && (
				<p className="max-w-2xl text-sm font-normal text-worklyst-text-sub">
					{project.descripcion}
				</p>
			)}

			<div className="flex flex-wrap items-center gap-3">
				<span
					role="progressbar"
					aria-valuenow={percent}
					aria-valuemin={0}
					aria-valuemax={100}
					className="h-1.5 w-32 overflow-hidden rounded-full bg-worklyst-border"
				>
					<span
						className="block h-full rounded-full bg-primary-500 transition-[width] duration-300"
						style={{ width: `${percent}%` }}
					/>
				</span>
				<span
					data-testid="board-progress"
					className="text-xs font-semibold text-worklyst-text-sub"
				>
					{completed} de {total} tareas completadas
				</span>
			</div>
		</header>
	);
}

function ProjectBoardView() {
	const isGuest = useAuthStore((state) => state.status === "guest");
	const { projectId } = Route.useParams();
	const {
		boardStatus,
		boardError,
		project,
		columns,
		activeFormColumn,
		openCreateForm,
		closeCreateForm,
		createTask,
		moveTask,
		toast,
	} = useProjectBoard(projectId);

	// El envío cierra el form solo si la creación tuvo éxito; si el backend
	// falla, `createTask` lanza, el form permanece abierto y el hook pinta
	// el toast tras hacer el rollback de la tarjeta optimista.
	const handleSubmitTask = async (
		columnKey: TaskStatusKey,
		title: string,
	): Promise<void> => {
		await createTask(columnKey, title);
		closeCreateForm();
	};

	if (isGuest) {
		return <Navigate to="/auth/signin" />;
	}

	return (
		<div className="mx-auto w-full max-w-7xl px-4 py-4 font-display text-worklyst-text md:px-6 lg:px-8">
			{boardStatus === "ready" && project && (
				<HeaderSlot>
					<Link
						to="/projects"
						className="flex items-center gap-1.5 text-sm font-semibold text-worklyst-text-sub transition-colors hover:text-worklyst-text"
					>
						<ArrowLeft className="size-4" strokeWidth={1.5} />
						Proyectos
					</Link>
					<span className="text-worklyst-text-sub">/</span>
					<span className="text-sm font-semibold text-worklyst-text">
						{project.nombre}
					</span>
				</HeaderSlot>
			)}

			{boardStatus === "loading" && <BoardHeaderSkeleton />}

			{boardStatus === "error" && <BoardError message={boardError} />}

			{boardStatus === "ready" && project && (
				<>
					<BoardHeader project={project} />

					<div
						data-testid="kanban-board"
						className="mt-6 grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-4"
					>
						{columns.map((column) => (
							<KanbanColumn
								key={column.key}
								column={column}
								activeFormColumn={activeFormColumn}
								onCreateTask={openCreateForm}
								onSubmitTask={handleSubmitTask}
								onCancelCreate={closeCreateForm}
								onMoveTask={moveTask}
							/>
						))}
					</div>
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
		</div>
	);
}
