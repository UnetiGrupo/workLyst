// Tarjeta muda de proyecto: solo renderiza props y dispara callbacks.
import { Link } from "@tanstack/react-router";
import { MoreHorizontal } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { AvatarGroup } from "#/components/common/avatar";
import { formatRelativeDate } from "#/lib/projects/format-date";
import type { Project, ProjectStatus } from "#/lib/projects/types";

interface ProjectCardProps {
	project: Project;
	/** Posición en el grid: define el delay del stagger de entrada. */
	index: number;
	onEdit: (project: Project) => void;
	onFinish: (project: Project) => void;
	onDelete: (project: Project) => void;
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

/**
 * Delays del stagger de entrada, no uniformes: cada tarjeta entra un poco
 * más tarde que la anterior pero la diferencia se comprime (0, 50, 90, 120…)
 * para que la cascada se sienta natural sin alargar la espera.
 */
const STAGGER_DELAYS_MS = [0, 50, 90, 120, 140, 150, 155, 160] as const;

function staggerDelay(index: number): number {
	return STAGGER_DELAYS_MS[Math.min(index, STAGGER_DELAYS_MS.length - 1)];
}

/** Clases compartidas por los items del menú de acciones. */
const MENU_ITEM_CLASSES =
	"flex w-full items-center px-3 py-2 text-left text-sm text-worklyst-text transition-[background-color,transform] duration-150 ease-[var(--ease-out)] hover:bg-worklyst-tiza-bg active:scale-[0.97]";

/** Calcula el porcentaje de progreso */
function calculateProgress(completadas: number, total: number): number {
	if (total === 0) return 0;
	return Math.round((completadas / total) * 100);
}

export function ProjectCard({
	project,
	index,
	onEdit,
	onFinish,
	onDelete,
}: ProjectCardProps) {
	const [menuOpen, setMenuOpen] = useState(false);
	const menuRef = useRef<HTMLDivElement>(null);

	useEffect(() => {
		if (!menuOpen) return;

		const handlePointerDown = (event: MouseEvent) => {
			if (menuRef.current && !menuRef.current.contains(event.target as Node)) {
				setMenuOpen(false);
			}
		};
		const handleKeyDown = (event: KeyboardEvent) => {
			if (event.key === "Escape") {
				setMenuOpen(false);
			}
		};

		document.addEventListener("mousedown", handlePointerDown);
		document.addEventListener("keydown", handleKeyDown);
		return () => {
			document.removeEventListener("mousedown", handlePointerDown);
			document.removeEventListener("keydown", handleKeyDown);
		};
	}, [menuOpen]);

	const runAction = (action: (project: Project) => void) => {
		setMenuOpen(false);
		action(project);
	};

	const progress = project.progreso;
	const hasTasks = progress && progress.total > 0;
	const progressPercent = hasTasks
		? calculateProgress(progress.completadas, progress.total)
		: 0;

	const miembrosList = project.miembros?.map((m) => m.nombre).filter(Boolean) ?? [];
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
			className="block"
		>
			<article
				style={{ animationDelay: `${staggerDelay(index)}ms` }}
				className="anim-fade-up flex flex-col rounded-xl border border-worklyst-border bg-worklyst-surface shadow-xs transition-[transform,box-shadow] duration-200 ease-[var(--ease-out)] hover:-translate-y-0.5 hover:shadow-md cursor-pointer"
			>
				{/* Header */}
				<div className="flex items-start justify-between gap-2 p-4 pb-3">
					<div className="min-w-0 flex-1">
						<h3 className="truncate text-[15px] font-bold text-worklyst-text">
							{project.nombre}
						</h3>
						<span
							className={`mt-1.5 inline-flex w-fit items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${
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

					<div ref={menuRef} className="relative">
						<button
							type="button"
							aria-label="Acciones del proyecto"
							aria-haspopup="menu"
							aria-expanded={menuOpen}
							onClick={(e) => {
								e.stopPropagation();
								e.preventDefault();
								setMenuOpen((open) => !open);
							}}
							className="flex size-7 items-center justify-center rounded-md text-worklyst-text-sub transition-[background-color,transform] duration-150 ease-[var(--ease-out)] hover:bg-worklyst-tiza-bg active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500/20"
						>
							<MoreHorizontal className="size-4" />
						</button>

						{menuOpen && (
							<div
								role="menu"
								className="anim-pop absolute top-full right-0 z-10 mt-1 w-36 origin-top-right overflow-hidden rounded-lg border border-worklyst-border bg-worklyst-surface py-1 shadow-md"
							>
								<button
									type="button"
									role="menuitem"
									onClick={(e) => {
										e.stopPropagation();
										e.preventDefault();
										runAction(onEdit);
									}}
									className={MENU_ITEM_CLASSES}
								>
									Editar
								</button>
								<button
									type="button"
									role="menuitem"
									disabled={project.estado === "finished"}
									onClick={(e) => {
										e.stopPropagation();
										e.preventDefault();
										runAction(onFinish);
									}}
									className={`${MENU_ITEM_CLASSES} disabled:cursor-not-allowed disabled:opacity-50`}
								>
									Finalizar
								</button>
								<button
									type="button"
									role="menuitem"
									onClick={(e) => {
										e.stopPropagation();
										e.preventDefault();
										runAction(onDelete);
									}}
									className={`${MENU_ITEM_CLASSES} text-red-600 hover:bg-red-50`}
								>
									Eliminar
								</button>
							</div>
						)}
					</div>
				</div>

				{/* Body */}
				<div className="flex flex-col gap-3 px-4 pb-4">
					{project.descripcion && (
						<p
							data-testid="project-description"
							className="line-clamp-2 text-xs leading-relaxed font-normal text-worklyst-text-sub"
						>
							{project.descripcion}
						</p>
					)}

					<div>
						<div className="mb-1.5 flex items-center justify-between">
							<span className="text-xs font-medium text-worklyst-text">
								Progreso
							</span>
							{hasTasks ? (
								<span className="text-xs font-semibold text-worklyst-text">
									{progressPercent}%
								</span>
							) : (
								<span className="text-xs text-worklyst-text-sub">
									Sin tareas aún
								</span>
							)}
						</div>
						<div className="h-1.5 w-full overflow-hidden rounded-full bg-worklyst-tiza-bg">
							{hasTasks && (
								<div
									className="h-full rounded-full bg-primary-500 transition-all duration-300"
									style={{ width: `${progressPercent}%` }}
								/>
							)}
						</div>
					</div>
				</div>

				{/* Footer */}
				<div className="flex items-center justify-between border-t border-worklyst-border px-4 py-3">
					{memberNames.length > 0 ? (
						<AvatarGroup names={memberNames} max={3} size="sm" />
					) : (
						<span className="text-[11px] text-worklyst-text-sub">
							Sin miembros
						</span>
					)}
					<span
						data-testid="project-date"
						className="text-[11px] font-medium text-worklyst-text-sub"
					>
						{formatRelativeDate(project.creadoEn)}
					</span>
				</div>
			</article>
		</Link>
	);
}
