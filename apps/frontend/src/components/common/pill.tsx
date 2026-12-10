import { motion } from "motion/react";

interface PillProps {
	label: string;
	active?: boolean;
	onClick?: () => void;
	layoutId?: string;
	children?: React.ReactNode;
}

export function Pill({
	label,
	active = false,
	onClick,
	layoutId,
	children,
}: PillProps) {
	return (
		<button
			type="button"
			onClick={onClick}
			aria-pressed={active}
			className={`relative rounded-full px-3 py-1.5 text-xs font-medium transition-colors ${
				active
					? "text-white"
					: "bg-worklyst-surface text-worklyst-text hover:bg-worklyst-text/70 hover:text-worklyst-surface"
			}`}
		>
			{active && (
				<motion.span
					layoutId={layoutId}
					transition={{ type: "spring", stiffness: 500, damping: 35 }}
					className="absolute inset-0 rounded-full bg-worklyst-text"
				/>
			)}
			<span className="relative z-10">
				{label}
				{children}
			</span>
		</button>
	);
}
