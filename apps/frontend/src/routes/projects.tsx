import { createFileRoute, Navigate, Outlet, useMatches } from "@tanstack/react-router";
import {
	AlertTriangle,
	FolderOpen,
	SearchX,
	SlidersHorizontal,
} from "lucide-react";
import { useEffect, useRef } from "react";

import { Button } from "#/components/common/button";
import { SearchBar } from "#/components/common/search-bar";
import { HeaderSlot } from "#/components/layout/header";
import { ConfirmDialog } from "#/components/projects/confirm-dialog";
import { FiltersDrawer } from "#/components/projects/filters-drawer";
import { ProjectCard } from "#/components/projects/project-card";
import { ProjectFormModal } from "#/components/projects/project-form-modal";
import { useProjects } from "#/hooks/use-projects";
import type { Project } from "#/lib/projects/types";
import { useAuthStore } from "#/stores/auth-store";

export const Route = createFileRoute("/projects")({ component: ProjectsView });

const GRID_SKELETON_KEYS = ["a", "b", "c", "d", "e", "f"];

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
					className="anim-fade-up flex h-[188px] flex-col gap-3 rounded-lg border border-worklyst-border bg-worklyst-surface p-4 shadow-xs"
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
		visibleProjects,
		isEmpty,
		hasNoResults,
		filters,
		setSearch,
		setStatus,
		activeRefinementCount,
		clearFilters,
		drawerOpen,
		openDrawer,
		closeDrawer,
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

	const gridRef = useRef<HTMLDivElement>(null);
	const focusOriginRef = useRef<{
		element: HTMLElement | null;
		projectId: string | null;
	}>({ element: null, projectId: null });

	const overlayOpen = drawerOpen || modal !== null || confirm !== null;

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

	const handleOpenDrawer = () => {
		rememberFocusOrigin();
		openDrawer();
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
	const hasChildRoute = matches.some(match => 
		match.routeId !== '/projects' && 
		match.routeId.startsWith('/projects/')
	);

	if (isGuest) {
		return <Navigate to="/auth/signin" />;
	}

	// Si hay una ruta hija, solo renderizar el Outlet
	if (hasChildRoute) {
		return <Outlet />;
	}

	return (
		<div className="mx-auto w-full max-w-7xl px-4 py-4 font-display text-worklyst-text md:px-6 lg:px-8">
			<HeaderSlot>
				<div className="min-w-0 flex-1">
					<SearchBar
						searchQuery={filters.search}
						setSearchQuery={setSearch}
						placeholder="Buscar proyectos..."
					/>
				</div>
				<Button onClick={handleOpenCreate}>Nuevo proyecto</Button>
			</HeaderSlot>

			<header className="flex flex-col gap-1">
				<h1 className="anim-fade-up text-2xl font-extrabold tracking-tight text-worklyst-text md:text-3xl 2xl:text-4xl">
					Proyectos
				</h1>
				<p
					style={{ animationDelay: "50ms" }}
					className="anim-fade-up text-sm font-normal text-worklyst-text-sub"
				>
					Crea, organiza y da seguimiento al trabajo de tu equipo.
				</p>
			</header>

			<section className="mt-6 flex flex-col gap-4">
				<div className="flex flex-wrap items-center justify-between gap-3">
					<h2 className="text-base font-semibold text-worklyst-text md:text-lg">
						Espacio de trabajo
					</h2>
				</div>

				<div className="flex items-center gap-2 overflow-x-auto pb-1">
					<button
						type="button"
						aria-label="Filtros"
						onClick={handleOpenDrawer}
						className="flex shrink-0 items-center gap-2 rounded-full border border-worklyst-border bg-worklyst-surface px-3.5 py-1.5 text-xs font-medium text-worklyst-text shadow-xs transition-[background-color,box-shadow,transform] duration-200 ease-[var(--ease-out)] hover:bg-worklyst-tiza-bg hover:shadow-sm active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500/20"
					>
						<SlidersHorizontal className="size-4" />
						<span>Filtros</span>
						{activeRefinementCount > 0 && (
							<span
								data-testid="filters-badge"
								className="flex size-4 items-center justify-center rounded-full bg-primary-600 text-[10px] font-bold text-white"
							>
								{activeRefinementCount}
							</span>
						)}
					</button>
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

				{listStatus === "ready" && !isEmpty && !hasNoResults && (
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
			</div>

			<FiltersDrawer
				open={drawerOpen}
				status={filters.status}
				onStatusChange={setStatus}
				onClear={clearFilters}
				onClose={closeDrawer}
			/>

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
