import { Link } from "@tanstack/react-router";

import { AvatarGroup } from "#/components/common/avatar";
import { formatRelativeDate } from "#/lib/projects/format-date";
import type { Project, ProjectStatus } from "#/lib/projects/types";

interface ProjectListProps {
	projects: Project[];
}

const STATUS_LABELS: Record<ProjectStatus, string> = {
	active: "Activo",
	finished: "Finalizado",
};

const STATUS_BADGE_CLASSES: Record<ProjectStatus, string> = {
	active: "border-primary-200 bg-primary-50 text-primary-700",
	finished: "border-emerald-200 bg-emerald-50 text-emerald-700",
};

const STATUS_DOT_CLASSES: Record<ProjectStatus, string> = {
	active: "bg-primary-500",
	finished: "bg-emerald-500",
};

function calculateProgress(completadas: number, total: number): number {
	if (total === 0) return 0;
	return Math.round((completadas / total) * 100);
}

function ListRow({ project }: { project: Project }) {
	const progress = project.progreso;
	const hasTasks = progress && progress.total > 0;
	const progressPercent = hasTasks
		? calculateProgress(progress.completadas, progress.total)
		: 0;

	const miembrosList =
		project.miembros?.map((m) => m.nombre).filter(Boolean) ?? [];
	const memberNames =
		miembrosList.length > 0
			? miembrosList
			: project.creadorNombre
				? [project.creadorNombre]
				: [];

	return (
		<Link
			to="/projects/$projectId"
			params={{ projectId: project.id }}
			className="block [&:last-child>div]:border-b-0"
		>
			<div className="grid grid-cols-1 gap-1.5 border-b border-worklyst-border/70 px-3.5 py-2 transition-colors hover:bg-worklyst-tiza/75 md:grid-cols-[minmax(0,1.8fr)_110px_130px_130px_110px] md:items-center md:gap-3">
				{/* Nombre */}
				<div className="min-w-0">
					<p className="truncate text-sm font-medium text-worklyst-text">
						{project.nombre}
					</p>
				</div>

				{/* Estado */}
				<div>
					<span
						className={`inline-flex w-fit items-center gap-1.5 rounded-full border px-2 py-0.5 text-[11px] font-medium ${
							STATUS_BADGE_CLASSES[project.estado]
						}`}
					>
						<span
							aria-hidden="true"
							className={`size-1.5 rounded-full ${STATUS_DOT_CLASSES[project.estado]}`}
						/>
						{STATUS_LABELS[project.estado]}
					</span>
				</div>

				{/* Progreso */}
				<div className="flex items-center gap-2.5">
					{hasTasks ? (
						<>
							<div className="h-1.5 flex-1 overflow-hidden rounded-full bg-worklyst-tiza-bg">
								<div
									className="h-full rounded-full bg-primary-500 transition-all duration-300"
									style={{ width: `${progressPercent}%` }}
								/>
							</div>
							<span className="text-xs font-medium text-worklyst-text-sub tabular-nums whitespace-nowrap">
								{progress.completadas}/{progress.total}
							</span>
						</>
					) : (
						<span className="text-xs text-worklyst-text-sub/70">
							Sin tareas
						</span>
					)}
				</div>

				{/* Miembros */}
				<div>
					{memberNames.length > 0 ? (
						<AvatarGroup names={memberNames} max={3} size="sm" />
					) : (
						<span className="text-xs text-worklyst-text-sub/70">—</span>
					)}
				</div>

				{/* Creado */}
				<div>
					<span className="text-xs text-worklyst-text-sub">
						{formatRelativeDate(project.creadoEn)}
					</span>
				</div>
			</div>
		</Link>
	);
}

export function ProjectList({ projects }: ProjectListProps) {
	return (
		<div className="overflow-hidden rounded-xl border border-worklyst-border bg-worklyst-surface shadow-xs">
			{/* Header de la tabla */}
			<div className="hidden items-center gap-3 border-b border-worklyst-border bg-worklyst-tiza/70 px-3.5 py-2 md:grid md:grid-cols-[minmax(0,1.8fr)_110px_130px_130px_110px]">
				<span className="text-xs font-medium text-worklyst-text-sub">
					Nombre
				</span>
				<span className="text-xs font-medium text-worklyst-text-sub">
					Estado
				</span>
				<span className="text-xs font-medium text-worklyst-text-sub">
					Progreso
				</span>
				<span className="text-xs font-medium text-worklyst-text-sub">
					Miembros
				</span>
				<span className="text-xs font-medium text-worklyst-text-sub">
					Creado
				</span>
			</div>

			{/* Filas */}
			<div>
				{projects.map((project) => (
					<ListRow key={project.id} project={project} />
				))}
			</div>
		</div>
	);
}
