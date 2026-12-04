import { getInitials } from "#/lib/projects/format-date";

interface AvatarProps {
	name?: string | null;
	size?: "sm" | "md";
	className?: string;
}

const SIZE_CLASSES = {
	sm: "size-6 text-[10px]",
	md: "size-8 text-xs",
} as const;

const COLORS = [
	"bg-primary-100 text-primary-700",
	"bg-emerald-100 text-emerald-700",
	"bg-amber-100 text-amber-700",
	"bg-purple-100 text-purple-700",
	"bg-pink-100 text-pink-700",
	"bg-cyan-100 text-cyan-700",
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

export function Avatar({ name, size = "sm", className = "" }: AvatarProps) {
	const initials = getInitials(name);
	const colorClass = getColorForName(name);
	const sizeClass = SIZE_CLASSES[size];

	return (
		<div
			className={`flex items-center justify-center rounded-full font-semibold ${sizeClass} ${colorClass} ${className}`}
			title={name || ""}
		>
			{initials}
		</div>
	);
}

interface AvatarGroupProps {
	names: string[];
	max?: number;
	size?: "sm" | "md";
}

export function AvatarGroup({ names, max = 3, size = "sm" }: AvatarGroupProps) {
	const visible = names.slice(0, max);
	const remaining = names.length - max;

	return (
		<div className="flex -space-x-2">
			{visible.map((name) => (
				<Avatar key={name} name={name} size={size} className="ring-2 ring-white" />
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
