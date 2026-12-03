// Tarjeta muda de proyecto: solo renderiza props y dispara callbacks.
import { Link } from "@tanstack/react-router";
import { MoreHorizontal } from "lucide-react";
import { useEffect, useRef, useState } from "react";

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

	return (
		<Link
			to="/projects/$projectId"
			params={{ projectId: project.id }}
			className="block"
		>
			<article
				style={{ animationDelay: `${staggerDelay(index)}ms` }}
				className="anim-fade-up flex flex-col gap-3 rounded-lg border border-worklyst-border bg-worklyst-surface p-4 shadow-xs transition-[transform,box-shadow] duration-200 ease-[var(--ease-out)] hover:-translate-y-0.5 hover:shadow-md cursor-pointer"
			>
				<div className="flex items-start justify-between gap-2">
					<span
						className={`inline-flex w-fit items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${
							STATUS_BADGE_CLASSES[project.estado]
						}`}
					>
						<span
							aria-hidden="true"
							className={`size-1.5 rounded-full ${STATUS_DOT_CLASSES[project.estado]}`}
						/>
						{STATUS_LABELS[project.estado]}
					</span>

					<div ref={menuRef} className="relative">
						<button
							type="button"
							aria-label="Acciones del proyecto"
							aria-haspopup="menu"
							aria-expanded={menuOpen}
							onClick={(e) => {
								e.stopPropagation();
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

				<div className="min-w-0">
					<h3 className="truncate text-[15px] font-bold text-worklyst-text">
						{project.nombre}
					</h3>
					{project.descripcion && (
						<p
							data-testid="project-description"
							className="mt-1.5 line-clamp-2 text-xs leading-relaxed font-normal text-worklyst-text-sub"
						>
							{project.descripcion}
						</p>
					)}
				</div>

				{/* Footer separado con un divider sutil. */}
				<div className="mt-auto border-t border-worklyst-border pt-3">
					<p className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] font-medium text-worklyst-text-sub">
						<span>
							Responsable:{" "}
							<span data-testid="project-owner">{project.creadorId}</span>
						</span>
						{project.creadoEn && <span>Creado el {project.creadoEn}</span>}
					</p>
				</div>
			</article>
		</Link>
	);
}
