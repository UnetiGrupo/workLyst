import { motion } from "motion/react";

interface PillProps {
	label: string;
	active?: boolean;
	onClick?: () => void;
	layoutId?: string;
	children?: React.ReactNode;
}

export function Pill({ label, active = false, onClick, layoutId, children }: PillProps) {
	return (
		<motion.button
			type="button"
			onClick={onClick}
			layoutId={layoutId}
			className={`rounded-full px-3 py-1.5 text-xs font-medium transition-colors ${
				active
					? "bg-worklyst-text text-white"
					: "bg-worklyst-surface text-worklyst-text hover:bg-worklyst-text/70 hover:text-worklyst-surface"
			}`}
		>
			{label}
			{children}
		</motion.button>
	);
}
