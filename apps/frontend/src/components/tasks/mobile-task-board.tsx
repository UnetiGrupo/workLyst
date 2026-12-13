/** Tablero móvil: tabs de estado y tarjetas que se deslizan para cambiar de estado. */
import { AnimatePresence, motion } from "motion/react";
import { useMemo, useState } from "react";

import { SwipeableTaskCard } from "#/components/tasks/swipeable-task-card";
import { TaskCard } from "#/components/tasks/task-card";
import {
	DEFAULT_STATUS_COLORS,
	STATUS_KEY_TO_LABEL,
} from "#/lib/tasks/mappers";
import {
	getMobileTabKey,
	getSwipeTarget,
	groupTasksByMobileTab,
	MOBILE_BOARD_TABS,
	type MobileBoardTabKey,
	type SwipeDirection,
} from "#/lib/tasks/mobile-board";
import type { Task, TaskStatusKey } from "#/lib/tasks/types";

interface MobileTaskBoardProps {
	tasks: Task[];
	onOpenDetails: (task: Task) => void;
	onMoveTask: (
		taskId: string,
		fromStatus: TaskStatusKey,
		toStatus: TaskStatusKey,
	) => Promise<void>;
}

export function MobileTaskBoard({
	tasks,
	onOpenDetails,
	onMoveTask,
}: MobileTaskBoardProps) {
	const [activeTab, setActiveTab] = useState<MobileBoardTabKey>("pending");
	const groups = useMemo(() => groupTasksByMobileTab(tasks), [tasks]);
	const visibleTasks = groups[activeTab];

	const handleSwipe = (task: Task, direction: SwipeDirection) => {
		const target = getSwipeTarget(getMobileTabKey(task.statusKey), direction);
		if (target) {
			void onMoveTask(task.id, task.statusKey, target);
		}
	};

	return (
		<div data-testid="mobile-task-board" className="flex flex-col gap-3">
			<div
				role="tablist"
				aria-label="Estado de las tareas"
				className="flex w-full items-center rounded-xl bg-worklyst-tiza-bg p-1"
			>
				{MOBILE_BOARD_TABS.map((tab) => {
					const isActive = tab === activeTab;
					return (
						<button
							key={tab}
							type="button"
							role="tab"
							aria-selected={isActive}
							onClick={() => setActiveTab(tab)}
							className={`relative flex min-w-0 flex-1 items-center justify-center gap-1.5 rounded-lg px-2 py-2 text-xs font-semibold transition-colors ${
								isActive
									? "text-worklyst-text"
									: "text-worklyst-text-sub hover:text-worklyst-text"
							}`}
						>
							{isActive && (
								<motion.span
									layoutId="mobile-board-tab"
									transition={{ type: "spring", stiffness: 500, damping: 35 }}
									className="absolute inset-0 rounded-lg bg-worklyst-surface shadow-sm"
								/>
							)}
							<span className="relative z-10 truncate">
								{STATUS_KEY_TO_LABEL[tab]}
							</span>
							<span className="relative z-10 tabular-nums">
								{groups[tab].length}
							</span>
						</button>
					);
				})}
			</div>

			<p className="text-center text-xs text-worklyst-text-sub">
				Desliza para cambiar de estado
			</p>

			{visibleTasks.length === 0 ? (
				<p className="py-8 text-center text-sm text-worklyst-text-sub">
					No hay tareas en este estado
				</p>
			) : (
				<div className="flex flex-col gap-2">
					<AnimatePresence initial={false}>
						{visibleTasks.map((task) => (
							<SwipeableTaskCard
								key={task.id}
								onSwipe={(direction) => handleSwipe(task, direction)}
							>
								<TaskCard
									task={task}
									columnColor={DEFAULT_STATUS_COLORS[task.statusKey]}
									canDrag={false}
									onOpenDetails={onOpenDetails}
									onMoveTask={onMoveTask}
								/>
							</SwipeableTaskCard>
						))}
					</AnimatePresence>
				</div>
			)}
		</div>
	);
}
