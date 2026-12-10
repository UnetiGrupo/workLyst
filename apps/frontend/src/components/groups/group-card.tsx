import { Folder, Users } from "lucide-react";

import type { Group } from "#/lib/groups/types";

// Tarjeta muda de grupo: solo renderiza props, sin acciones (el detalle es futuro).

interface GroupCardProps {
	group: Group;
}

/** Etiqueta de contador con singular cuando el total es 1. */
function countLabel(total: number, singular: string, plural: string): string {
	return total === 1 ? `1 ${singular}` : `${total} ${plural}`;
}

export function GroupCard({ group }: GroupCardProps) {
	return (
		<article
			data-testid="group-card"
			data-group-id={group.id}
			className="flex flex-col gap-3 rounded-lg border border-worklyst-border bg-worklyst-surface p-5 shadow-sm"
		>
			{/* Cabecera: icono, nombre y creador */}
			<div className="flex items-start gap-3">
				<div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-primary-100 text-primary-600">
					<Users className="size-5" aria-hidden="true" />
				</div>
				<div className="flex min-w-0 flex-col">
					<h2 className="truncate text-base font-bold text-worklyst-text">
						{group.nombre}
					</h2>
					<p className="text-xs text-worklyst-text-sub">
						Creado por {group.creador ?? "Ti"}
					</p>
				</div>
			</div>

			{/* Descripción opcional */}
			{group.descripcion && (
				<p className="line-clamp-2 text-xs text-worklyst-text-sub">
					{group.descripcion}
				</p>
			)}

			{/* Meta inferior: contadores */}
			<div className="flex items-center gap-3 text-xs font-medium text-worklyst-text-sub">
				<span className="flex items-center gap-1">
					<Users className="size-3.5" aria-hidden="true" strokeWidth={1.5} />
					{countLabel(group.totalMiembros, "Miembro", "Miembros")}
				</span>
				<span className="flex items-center gap-1">
					<Folder className="size-3.5" aria-hidden="true" strokeWidth={1.5} />
					{countLabel(group.totalProyectos, "Proyecto", "Proyectos")}
				</span>
			</div>
		</article>
	);
}
