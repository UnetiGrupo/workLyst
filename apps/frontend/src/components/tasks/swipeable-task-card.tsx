/** Envoltorio que detecta el swipe horizontal de una tarjeta para cambiar de estado (móvil). */
import { motion } from "motion/react";
import type { ReactNode } from "react";

import {
	resolveSwipeDirection,
	type SwipeDirection,
} from "#/lib/tasks/mobile-board";

interface SwipeableTaskCardProps {
	/** Recibe la dirección del swipe ya superado el umbral. */
	onSwipe: (direction: SwipeDirection) => void;
	children: ReactNode;
}

export function SwipeableTaskCard({
	onSwipe,
	children,
}: SwipeableTaskCardProps) {
	return (
		<motion.div
			drag="x"
			dragConstraints={{ left: 0, right: 0 }}
			dragElastic={0.25}
			dragDirectionLock
			onDragEnd={(_event, info) => {
				const direction = resolveSwipeDirection(info.offset.x);
				if (direction) {
					onSwipe(direction);
				}
			}}
			className="touch-pan-y"
		>
			{children}
		</motion.div>
	);
}
