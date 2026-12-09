import type { HTMLAttributes } from "react";

import { getInitials } from "#/lib/projects/format-date";

interface AvatarProps extends HTMLAttributes<HTMLDivElement> {
	name?: string | null;
	size?: "sm" | "md";
	/** Resaltar con borde distintivo (para el creador). */
	highlighted?: boolean;
}

const SIZE_CLASSES = {
	sm: "size-6 text-[10px]",
	md: "size-8 text-xs",
} as const;

const COLORS = [
	"bg-primary-500 text-white",
	"bg-emerald-500 text-white",
	"bg-amber-500 text-white",
	"bg-purple-500 text-white",
	"bg-pink-500 text-white",
	"bg-cyan-500 text-white",
];

function getColorForName(name: string | undefined | null): string {
	if (!name) return COLORS[0]; // Color por defecto si no hay nombre
	let hash = 0;
	for (let i = 0; i < name.length; i++) {
		hash = name.charCodeAt(i) + ((hash << 5) - hash);
	}
	const index = Math.abs(hash) % COLORS.length;
	return COLORS[index];
}

export function Avatar({
	name,
	size = "sm",
	className = "",
	highlighted = false,
	...props
}: AvatarProps) {
	const initials = getInitials(name);
	const colorClass = getColorForName(name);
	const sizeClass = SIZE_CLASSES[size];

	return (
		<div
			className={`relative flex shrink-0 items-center justify-center rounded-full font-semibold ${sizeClass} ${colorClass} ${className}`}
			title={name || ""}
			{...props}
		>
			{initials}
			{highlighted && (
				<span
					aria-hidden="true"
					className="absolute -top-0.5 -right-0.5 size-2 rounded-full bg-amber-400 ring-1 ring-white"
				/>
			)}
		</div>
	);
}

interface AvatarGroupProps {
	names: string[];
	max?: number;
	size?: "sm" | "md";
	/** Nombre del miembro destacado (ej: el creador). */
	highlightName?: string | null;
}

export function AvatarGroup({
	names,
	max = 3,
	size = "sm",
	highlightName = null,
}: AvatarGroupProps) {
	const visible = names.slice(0, max);
	const remaining = names.length - max;

	return (
		<div className="flex -space-x-2">
			{visible.map((name) => (
				<Avatar
					key={name}
					name={name}
					size={size}
					className="ring-2 ring-white"
					highlighted={name === highlightName}
				/>
			))}
			{remaining > 0 && (
				<div
					className={`flex items-center justify-center rounded-full bg-worklyst-tiza-bg font-semibold text-worklyst-text-sub ring-2 ring-white ${
						size === "sm" ? "size-6 text-[10px]" : "size-8 text-xs"
					}`}
				>
					+{remaining}
				</div>
			)}
		</div>
	);
}
