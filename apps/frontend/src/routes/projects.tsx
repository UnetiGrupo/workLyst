import {
	createFileRoute,
	Navigate,
	Outlet,
	useMatches,
} from "@tanstack/react-router";
import { AlertTriangle, FolderOpen, Plus, SearchX } from "lucide-react";
import { motion } from "motion/react";
import { useEffect, useMemo, useRef } from "react";

import { Button } from "#/components/common/button";
import { Pill } from "#/components/common/pill";
import { SearchBar } from "#/components/common/search-bar";
import { ConfirmDialog } from "#/components/projects/confirm-dialog";
import { ProjectCard } from "#/components/projects/project-card";
import { ProjectFormModal } from "#/components/projects/project-form-modal";
import { ProjectList } from "#/components/projects/project-list";
import { usePersistedTab } from "#/hooks/use-persisted-tab";
import { useProjects } from "#/hooks/use-projects";
import type { Project } from "#/lib/projects/types";
import { useAuthStore } from "#/stores/auth-store";

export const Route = createFileRoute("/projects")({ component: ProjectsView });

const GRID_SKELETON_KEYS = ["a", "b", "c", "d", "e", "f"];
const PROJECT_VIEW_MODES = ["grid", "list"] as const;
const PROJECTS_VIEW_STORAGE_KEY = "worklyst.projects.viewMode";

/** Bloque gris de placeholder dentro de una tarjeta esqueleto. */
function SkeletonLine({ className }: { className: string }) {
	return (
		<div
			className={`animate-pulse rounded-full bg-worklyst-tiza-bg ${className}`}
		/>
	);
}

function GridSkeleton() {
	return (
		<section
			aria-label="Cargando proyectos"
			aria-busy="true"
			className="grid grid-cols-1 gap-4 sm:grid-cols-2 md:grid-cols-3"
		>
			{GRID_SKELETON_KEYS.map((key, index) => (
				<div
					key={key}
					style={{ animationDelay: `${index * 50}ms` }}
					className="anim-fade-up flex h-47 flex-col gap-3 rounded-lg border border-worklyst-border bg-worklyst-surface p-4 shadow-xs"
				>
					<div className="space-y-3">
						<SkeletonLine className="h-4 w-20" />
						<SkeletonLine className="h-4 w-3/4" />
						<SkeletonLine className="h-3 w-full" />
						<SkeletonLine className="h-3 w-2/3" />
					</div>
					<div className="mt-auto">
						<SkeletonLine className="h-3 w-1/2" />
					</div>
				</div>
			))}
		</section>
	);
}

function EmptyWorkspace({ onCreate }: { onCreate: () => void }) {
	return (
		<div
			data-testid="empty-workspace"
			className="anim-fade-up flex flex-col items-center gap-4 rounded-lg border border-dashed border-worklyst-border bg-worklyst-surface px-6 py-12 text-center"
		>
			<div className="flex size-12 items-center justify-center rounded-full bg-worklyst-tiza-bg">
				<FolderOpen
					className="size-6 text-worklyst-text-sub"
					strokeWidth={1.5}
				/>
			</div>
			<div className="space-y-1">
				<p className="text-sm font-semibold text-worklyst-text">
					Aún no hay proyectos
				</p>
				<p className="text-xs font-normal text-worklyst-text-sub">
					Crea el primero para empezar a organizar el trabajo de tu equipo.
				</p>
			</div>
			<Button onClick={onCreate}>Nuevo proyecto</Button>
		</div>
	);
}

function EmptyResults({ onClear }: { onClear: () => void }) {
	return (
		<div
			data-testid="empty-results"
			className="anim-fade-up flex flex-col items-center gap-4 rounded-lg border border-dashed border-worklyst-border bg-worklyst-surface px-6 py-12 text-center"
		>
			<div className="flex size-12 items-center justify-center rounded-full bg-worklyst-tiza-bg">
				<SearchX className="size-6 text-worklyst-text-sub" strokeWidth={1.5} />
			</div>
			<div className="space-y-1">
				<p className="text-sm font-semibold text-worklyst-text">
					No se encontraron proyectos
				</p>
				<p className="text-xs font-normal text-worklyst-text-sub">
					Ajusta la búsqueda o limpia los filtros para verlos todos.
				</p>
			</div>
			<Button variant="brand" onClick={onClear}>
				Limpiar filtros
			</Button>
		</div>
	);
}

function ListError({
	message,
	onRetry,
}: {
	message: string | null;
	onRetry: () => void;
}) {
	return (
		<div
			role="alert"
			className="flex flex-col items-center gap-3 rounded-lg border border-red-200 bg-red-50 px-6 py-10 text-center"
		>
			<AlertTriangle className="size-8 text-red-500" strokeWidth={1.5} />
			<p className="text-sm font-medium text-red-600">
				{message ?? "No pudimos cargar los proyectos."}
			</p>
			<Button onClick={onRetry}>Reintentar</Button>
		</div>
	);
}

export function ProjectsView() {
	const isGuest = useAuthStore((state) => state.status === "guest");
	const matches = useMatches();

	const {
		listStatus,
		listError,
		load,
		refresh,
		projects,
		visibleProjects,
		isEmpty,
		hasNoResults,
		filters,
		setSearch,
		setStatus,
		clearFilters,
		modal,
		openCreateModal,
		openEditModal,
		closeModal,
		confirm,
		openFinishConfirm,
		openDeleteConfirm,
		closeConfirm,
		formPending,
		formError,
		submitForm,
		confirmPending,
		confirmError,
		confirmAction,
	} = useProjects();

	// Configuración de pills de filtro
	const filterPills = [
		{ value: "todos" as const, label: "Todos" },
		{ value: "active" as const, label: "Activos" },
		{ value: "finished" as const, label: "Completados" },
	];

	// Conteos por estado para mostrar en los pills
	const projectCounts = useMemo(() => {
		const counts = {
			todos: projects.length,
			active: 0,
			finished: 0,
		};
		for (const project of projects) {
			counts[project.estado]++;
		}
		return counts;
	}, [projects]);

	// Modo de vista (grid/lista) persistido en localStorage
	const [viewMode, setViewMode] = usePersistedTab(
		PROJECTS_VIEW_STORAGE_KEY,
		"grid",
		PROJECT_VIEW_MODES,
	);

	const gridRef = useRef<HTMLDivElement>(null);
	const focusOriginRef = useRef<{
		element: HTMLElement | null;
		projectId: string | null;
	}>({ element: null, projectId: null });

	const overlayOpen = modal !== null || confirm !== null;

	// Tras una mutación o el cierre de un overlay devuelve el foco al disparador
	// si sigue en el DOM; si la tarjeta desapareció o dejó de cumplir los
	// filtros, al contenedor del grid para no perderlo.
	useEffect(() => {
		const { element, projectId } = focusOriginRef.current;
		if (!element || overlayOpen) {
			return;
		}
		focusOriginRef.current = { element: null, projectId: null };
		const stillVisible =
			projectId === null ||
			visibleProjects.some((project) => project.id === projectId);
		if (!element.isConnected || !stillVisible) {
			gridRef.current?.focus();
		}
	}, [overlayOpen, visibleProjects]);

	const rememberFocusOrigin = (projectId: string | null = null) => {
		focusOriginRef.current = {
			element: document.activeElement as HTMLElement | null,
			projectId,
		};
	};

	const handleOpenCreate = () => {
		rememberFocusOrigin();
		openCreateModal();
	};

	const handleOpenEdit = (project: Project) => {
		rememberFocusOrigin(project.id);
		openEditModal(project);
	};

	const handleOpenFinish = (project: Project) => {
		rememberFocusOrigin(project.id);
		openFinishConfirm(project);
	};

	const handleOpenDelete = (project: Project) => {
		rememberFocusOrigin(project.id);
		openDeleteConfirm(project);
	};

	// Detectar si hay una ruta hija activa (como /projects/$projectId)
	const hasChildRoute = matches.some(
		(match) =>
			match.routeId !== "/projects" && match.routeId.startsWith("/projects/"),
	);

	// Al volver de una subruta (detalle de proyecto) el layout no se desmontó y el
	// hook conserva los datos de la visita anterior: refresco silencioso para que
	// las cards reflejen los cambios hechos dentro del proyecto.
	const wasChildRouteRef = useRef(false);
	useEffect(() => {
		const wasChild = wasChildRouteRef.current;
		wasChildRouteRef.current = hasChildRoute;
		if (wasChild && !hasChildRoute) {
			void refresh();
		}
	}, [hasChildRoute, refresh]);

	if (isGuest) {
		return <Navigate to="/auth/signin" />;
	}

	// Si hay una ruta hija, solo renderizar el Outlet
	if (hasChildRoute) {
		return <Outlet />;
	}

	return (
		<div className="mx-auto w-full max-w-7xl px-4 py-4 font-display text-worklyst-text md:px-6 lg:px-8">
			<header className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between md:gap-4">
				<div className="flex flex-col gap-1">
					<h1 className="anim-fade-up text-2xl font-bold tracking-tight text-worklyst-text">
						Proyectos
					</h1>
					<p
						style={{ animationDelay: "50ms" }}
						className="anim-fade-up hidden text-xs font-normal text-worklyst-text-sub md:block"
					>
						Crea, organiza y da seguimiento al trabajo de tu equipo.
					</p>
				</div>
				<div className="flex w-full items-center gap-3 md:w-auto">
					<div className="min-w-0 flex-1 md:flex-none">
						<SearchBar
							searchQuery={filters.search}
							setSearchQuery={setSearch}
							placeholder="Buscar proyectos..."
							className="h-10 w-full md:w-96"
						/>
					</div>
					<Button
						onClick={handleOpenCreate}
						className="hidden h-10 bg-primary-600 hover:bg-primary-700 md:inline-flex"
					>
						Nuevo proyecto
					</Button>
				</div>
			</header>

			<button
				type="button"
				onClick={handleOpenCreate}
				aria-label="Crear proyecto"
				className="fixed right-4 bottom-20 z-40 flex size-14 cursor-pointer items-center justify-center rounded-full bg-primary-600 text-white shadow-lg transition-all hover:bg-primary-700 active:scale-95 md:hidden"
			>
				<Plus className="size-6" strokeWidth={2} />
			</button>

			<section className="mt-6 flex flex-col gap-4">
				<div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
					<div className="flex flex-wrap items-center gap-2">
						{filterPills.map((pill) => {
							const isActive = filters.status === pill.value;
							const count = projectCounts[pill.value];

							return (
								<Pill
									key={pill.value}
									label={pill.label}
									active={isActive}
									onClick={() => setStatus(pill.value)}
									layoutId="project-status"
								>
									{isActive && <span> · {count}</span>}
								</Pill>
							);
						})}
					</div>
					<div
						role="tablist"
						aria-label="Vista de proyectos"
						className="flex w-full items-center gap-1 border-b border-worklyst-border md:w-auto"
					>
						<button
							type="button"
							role="tab"
							aria-selected={viewMode === "grid"}
							onClick={() => setViewMode("grid")}
							className={`relative flex-1 px-3 py-2 text-xs transition-colors md:flex-none ${
								viewMode === "grid"
									? "font-semibold text-primary-600"
									: "font-medium text-worklyst-text-sub hover:text-worklyst-text"
							}`}
						>
							Cuadrícula
							{viewMode === "grid" && (
								<motion.span
									layoutId="projects-view-tab"
									transition={{ type: "spring", stiffness: 500, damping: 35 }}
									className="absolute right-0 bottom-0 left-0 h-0.5 bg-primary-500"
								/>
							)}
						</button>
						<button
							type="button"
							role="tab"
							aria-selected={viewMode === "list"}
							onClick={() => setViewMode("list")}
							className={`relative flex-1 px-3 py-2 text-xs transition-colors md:flex-none ${
								viewMode === "list"
									? "font-semibold text-primary-600"
									: "font-medium text-worklyst-text-sub hover:text-worklyst-text"
							}`}
						>
							Lista
							{viewMode === "list" && (
								<motion.span
									layoutId="projects-view-tab"
									transition={{ type: "spring", stiffness: 500, damping: 35 }}
									className="absolute right-0 bottom-0 left-0 h-0.5 bg-primary-500"
								/>
							)}
						</button>
					</div>
				</div>
			</section>

			<div
				ref={gridRef}
				data-testid="projects-grid"
				tabIndex={-1}
				className="mt-5 outline-none"
			>
				{listStatus === "loading" && <GridSkeleton />}

				{listStatus === "error" && (
					<ListError message={listError} onRetry={load} />
				)}

				{listStatus === "ready" && isEmpty && (
					<EmptyWorkspace onCreate={handleOpenCreate} />
				)}

				{listStatus === "ready" && hasNoResults && (
					<EmptyResults onClear={clearFilters} />
				)}

				{listStatus === "ready" &&
					!isEmpty &&
					!hasNoResults &&
					viewMode === "grid" && (
						<div className="grid grid-cols-1 gap-4 sm:grid-cols-2 md:grid-cols-3">
							{visibleProjects.map((project, index) => (
								<ProjectCard
									key={project.id}
									project={project}
									index={index}
									onEdit={handleOpenEdit}
									onFinish={handleOpenFinish}
									onDelete={handleOpenDelete}
								/>
							))}
						</div>
					)}

				{listStatus === "ready" &&
					!isEmpty &&
					!hasNoResults &&
					viewMode === "list" && <ProjectList projects={visibleProjects} />}
			</div>

			<ProjectFormModal
				open={modal !== null}
				mode={modal?.mode ?? "create"}
				project={modal?.project ?? null}
				pending={formPending}
				error={formError}
				onSubmit={submitForm}
				onClose={closeModal}
			/>

			<ConfirmDialog
				open={confirm !== null}
				action={confirm?.action ?? "finish"}
				projectName={confirm?.project.nombre ?? ""}
				pending={confirmPending}
				error={confirmError}
				onConfirm={confirmAction}
				onClose={closeConfirm}
			/>
		</div>
	);
}
