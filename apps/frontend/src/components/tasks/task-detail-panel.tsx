/** Inspector lateral para consultar y editar una tarea sin perder el tablero. */
import { CalendarDays, Clock3, Pencil, Save, UserRound, X } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { Avatar } from "#/components/common/avatar";
import { Button } from "#/components/common/button";
import { Input } from "#/components/common/input";
import { Select } from "#/components/common/select";
import { formatDueDate } from "#/lib/tasks/format-date";
import {
	createTaskEditorDraft,
	type TaskEditorDraft,
} from "#/lib/tasks/task-editor";
import type {
	Member,
	Task,
	TaskStatusKey,
	TaskUpdateFeedback,
} from "#/lib/tasks/types";

interface TaskDetailPanelProps {
	task: Task | null;
	projectName: string;
	members: Member[];
	saveFeedback: TaskUpdateFeedback | null;
	onClose: () => void;
	onSave: (taskId: string, draft: TaskEditorDraft) => void;
	onClearSaveFeedback: () => void;
}

const STATUS_OPTIONS: { value: TaskStatusKey; label: string }[] = [
	{ value: "pending", label: "Pendiente" },
	{ value: "in_progress", label: "En progreso" },
	{ value: "completed", label: "Completada" },
	{ value: "overdue", label: "Vencida" },
];

function getStatusOptions(currentStatus: TaskStatusKey) {
	return STATUS_OPTIONS.filter(
		(status) => status.value !== "overdue" || currentStatus === "overdue",
	).map((status) => ({
		value: status.value,
		label: status.value === "overdue" ? "Vencida · automática" : status.label,
	}));
}

const STATUS_CLASSES: Record<TaskStatusKey, string> = {
	pending: "border-slate-200 bg-slate-100 text-slate-700",
	in_progress: "border-primary-200 bg-primary-50 text-primary-700",
	completed: "border-emerald-200 bg-emerald-50 text-emerald-700",
	overdue: "border-red-200 bg-red-50 text-red-700",
};

const FOCUSABLE_SELECTOR =
	'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

function formatTaskDate(date: string): string {
	return formatDueDate(date);
}

export function TaskDetailPanel({
	task,
	projectName,
	members,
	saveFeedback,
	onClose,
	onSave,
	onClearSaveFeedback,
}: TaskDetailPanelProps) {
	const panelRef = useRef<HTMLElement>(null);
	const closeButtonRef = useRef<HTMLButtonElement>(null);
	const formRef = useRef<HTMLFormElement>(null);
	const triggerRef = useRef<HTMLElement | null>(null);
	const onCloseRef = useRef(onClose);
	const taskIdRef = useRef(task?.id);
	const [isEditing, setIsEditing] = useState(false);
	const [draft, setDraft] = useState<TaskEditorDraft | null>(
		task ? createTaskEditorDraft(task) : null,
	);
	const currentFeedback =
		task && saveFeedback?.taskId === task.id ? saveFeedback : null;
	const pending = currentFeedback?.status === "pending";
	const error =
		currentFeedback?.status === "error" ? currentFeedback.message : null;
	const saved = currentFeedback?.status === "success";

	onCloseRef.current = onClose;

	useEffect(() => {
		if (task?.id === taskIdRef.current) return;
		taskIdRef.current = task?.id;
		if (!task) {
			setDraft(null);
			setIsEditing(false);
			return;
		}
		setDraft(createTaskEditorDraft(task));
		setIsEditing(false);
	}, [task]);

	const isOpen = task !== null;

	useEffect(() => {
		if (!isOpen) return;

		triggerRef.current = document.activeElement as HTMLElement | null;
		closeButtonRef.current?.focus();
		const previousOverflow = document.body.style.overflow;
		document.body.style.overflow = "hidden";

		const handleKeyDown = (event: KeyboardEvent) => {
			if (event.key === "Escape") {
				event.preventDefault();
				onCloseRef.current();
				return;
			}
			if (event.key !== "Tab") return;

			const panel = panelRef.current;
			if (!panel) return;
			const focusable = Array.from(
				panel.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR),
			);
			if (focusable.length === 0) {
				event.preventDefault();
				panel.focus();
				return;
			}

			const first = focusable[0];
			const last = focusable[focusable.length - 1];
			const active = document.activeElement;
			if (event.shiftKey && (active === first || active === panel)) {
				event.preventDefault();
				last.focus();
			} else if (!event.shiftKey && active === last) {
				event.preventDefault();
				first.focus();
			}
		};

		document.addEventListener("keydown", handleKeyDown);
		return () => {
			document.removeEventListener("keydown", handleKeyDown);
			document.body.style.overflow = previousOverflow;
			const trigger = triggerRef.current;
			if (trigger?.isConnected) trigger.focus();
			triggerRef.current = null;
		};
	}, [isOpen]);

	useEffect(() => {
		if (isEditing) {
			panelRef.current
				?.querySelector<HTMLInputElement>("#task-detail-title-input")
				?.focus();
		}
	}, [isEditing]);

	useEffect(() => {
		if (currentFeedback?.status === "success") {
			setIsEditing(false);
		}
	}, [currentFeedback?.status]);

	const handleSave = (event: FormEvent<HTMLFormElement>) => {
		event.preventDefault();
		if (!task || !draft || pending) return;
		onSave(task.id, draft);
	};

	if (typeof document === "undefined") {
		return null;
	}

	return createPortal(
		<AnimatePresence>
			{task && (
				<motion.div
					key="task-detail-panel"
					className="fixed inset-0 z-50"
					initial={{ opacity: 0 }}
					animate={{ opacity: 1 }}
					exit={{ opacity: 0 }}
				>
					<motion.button
						type="button"
						aria-label="Cerrar detalles de tarea"
						tabIndex={-1}
						onClick={onClose}
						className="absolute inset-0 cursor-default bg-slate-900/40"
						initial={{ opacity: 0 }}
						animate={{ opacity: 1 }}
						exit={{ opacity: 0 }}
						transition={{ duration: 0.18 }}
					/>
					<motion.aside
						ref={panelRef}
						role="dialog"
						aria-modal="true"
						aria-labelledby="task-detail-title"
						tabIndex={-1}
						className="absolute inset-y-0 right-0 flex w-full flex-col border-l border-worklyst-border bg-worklyst-surface shadow-xl outline-none sm:w-[32rem] lg:w-[38rem]"
						initial={{ x: "100%" }}
						animate={{ x: 0 }}
						exit={{ x: "100%" }}
						transition={{ duration: 0.22, ease: [0.23, 1, 0.32, 1] }}
					>
						<header className="flex items-start justify-between gap-4 border-b border-worklyst-border px-5 py-4 sm:px-7">
							<div className="min-w-0">
								<p className="truncate text-xs font-medium text-worklyst-text-sub">
									{projectName}
								</p>
								<h2
									id="task-detail-title"
									className="mt-1 text-sm font-bold text-worklyst-text"
								>
									Detalles de la tarea
								</h2>
							</div>
							<button
								ref={closeButtonRef}
								type="button"
								aria-label="Cerrar panel de tarea"
								onClick={onClose}
								className="flex size-8 shrink-0 items-center justify-center rounded-md text-worklyst-text-sub transition-[background-color,transform] duration-150 ease-[var(--ease-out)] hover:bg-worklyst-tiza-bg active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500/20"
							>
								<X className="size-4" />
							</button>
						</header>

						<div className="flex-1 overflow-y-auto px-5 py-6 sm:px-7">
							<div className="flex items-start justify-between gap-4">
								<div className="min-w-0 flex-1">
									<span
										className={`inline-flex items-center rounded-full border px-2.5 py-1 text-[11px] font-semibold ${STATUS_CLASSES[task.statusKey]}`}
									>
										{task.statusLabel}
									</span>
									{isEditing && draft ? (
										<div className="mt-5">
											<Input
												id="task-detail-title-input"
												label="Título"
												value={draft.title}
												disabled={pending}
												onChange={(event) =>
													setDraft({ ...draft, title: event.target.value })
												}
											/>
										</div>
									) : (
										<h1 className="mt-4 break-words text-2xl font-bold leading-tight tracking-tight text-worklyst-text">
											{task.title}
										</h1>
									)}
								</div>
								{!isEditing && (
									<Button
										variant="brand"
										onClick={() => {
											setDraft(createTaskEditorDraft(task));
											onClearSaveFeedback();
											setIsEditing(true);
										}}
										className="h-9 shrink-0 px-3 text-xs"
									>
										<Pencil aria-hidden="true" className="size-3.5" />
										Editar
									</Button>
								)}
							</div>

							{isEditing && draft ? (
								<form
									ref={formRef}
									id="task-detail-form"
									onSubmit={(event) => void handleSave(event)}
									className="mt-7 flex flex-col gap-5"
								>
									<div className="flex flex-col gap-1.5">
										<label
											htmlFor="task-detail-description"
											className="text-xs font-medium text-worklyst-text"
										>
											Descripción
										</label>
										<textarea
											id="task-detail-description"
											value={draft.description}
											disabled={pending}
											onChange={(event) =>
												setDraft({ ...draft, description: event.target.value })
											}
											rows={5}
											className="w-full resize-y rounded-lg border border-worklyst-border bg-white px-3 py-2.5 text-sm leading-relaxed text-worklyst-text placeholder:text-worklyst-text-sub transition-all focus:border-primary-500 focus:ring-2 focus:ring-primary-500/20 focus:outline-none"
											placeholder="Añade contexto para esta tarea"
										/>
									</div>

									<div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
										<Select
											label="Estado"
											value={draft.statusKey}
											options={getStatusOptions(draft.statusKey)}
											disabled={pending}
											onChange={(value) => {
												const nextStatus = STATUS_OPTIONS.find(
													(status) => status.value === value,
												)?.value;
												if (nextStatus) {
													setDraft({ ...draft, statusKey: nextStatus });
												}
											}}
										/>

										<Select
											label="Asignado a"
											value={draft.assignedTo}
											options={[
												{ value: "", label: "Sin asignar" },
												...(draft.assignedTo &&
												!members.some(
													(member) => member.id === draft.assignedTo,
												)
													? [
															{
																value: draft.assignedTo,
																label:
																	task.assignedToName ?? "Responsable actual",
															},
														]
													: []),
												...members.map((member) => ({
													value: member.id,
													label: member.nombre,
												})),
											]}
											disabled={pending}
											onChange={(assignedTo) =>
												setDraft({ ...draft, assignedTo })
											}
										/>
									</div>

									<div className="flex flex-col gap-1.5 sm:max-w-xs">
										<label
											htmlFor="task-detail-due-date"
											className="text-xs font-medium text-worklyst-text"
										>
											Fecha límite
										</label>
										<div className="relative">
											<CalendarDays
												aria-hidden="true"
												className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-worklyst-text-sub"
											/>
											<input
												id="task-detail-due-date"
												type="date"
												value={draft.dueDate}
												disabled={pending}
												onChange={(event) =>
													setDraft({ ...draft, dueDate: event.target.value })
												}
												className="w-full appearance-none rounded-lg border border-worklyst-border bg-white py-2.5 pr-3 pl-10 text-sm text-worklyst-text accent-primary-600 transition-colors hover:border-primary-200 focus:border-primary-500 focus:ring-2 focus:ring-primary-500/20 focus:outline-none disabled:cursor-not-allowed disabled:opacity-60"
											/>
										</div>
									</div>
								</form>
							) : (
								<div className="mt-7 flex flex-col gap-7">
									<section aria-labelledby="task-description-heading">
										<h3
											id="task-description-heading"
											className="text-[11px] font-bold tracking-wider text-worklyst-text-sub uppercase"
										>
											Descripción
										</h3>
										<p className="mt-2 whitespace-pre-wrap break-words text-sm leading-relaxed text-worklyst-text">
											{task.description || "Sin descripción añadida."}
										</p>
									</section>

									<section aria-labelledby="task-information-heading">
										<h3
											id="task-information-heading"
											className="text-[11px] font-bold tracking-wider text-worklyst-text-sub uppercase"
										>
											Información
										</h3>
										<dl className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
											<div className="rounded-lg border border-worklyst-border bg-worklyst-tiza/70 p-3">
												<dt className="flex items-center gap-2 text-xs text-worklyst-text-sub">
													<UserRound className="size-3.5" />
													Responsable
												</dt>
												<dd className="mt-2 flex min-w-0 items-center gap-2 text-sm font-medium text-worklyst-text">
													{task.assignedToName ? (
														<>
															<Avatar name={task.assignedToName} size="sm" />
															<span className="truncate">
																{task.assignedToName}
															</span>
														</>
													) : (
														"Sin asignar"
													)}
												</dd>
											</div>
											<div className="rounded-lg border border-worklyst-border bg-worklyst-tiza/70 p-3">
												<dt className="flex items-center gap-2 text-xs text-worklyst-text-sub">
													<CalendarDays className="size-3.5" />
													Fecha límite
												</dt>
												<dd className="mt-2 text-sm font-medium text-worklyst-text">
													{task.dueDate
														? formatTaskDate(task.dueDate)
														: "Sin fecha"}
												</dd>
											</div>
											<div className="rounded-lg border border-worklyst-border bg-worklyst-tiza/70 p-3">
												<dt className="flex items-center gap-2 text-xs text-worklyst-text-sub">
													<Clock3 className="size-3.5" />
													Creada
												</dt>
												<dd className="mt-2 text-sm font-medium text-worklyst-text">
													{formatTaskDate(task.createdAt)}
												</dd>
											</div>
											{task.agentStatus && (
												<div className="rounded-lg border border-worklyst-border bg-worklyst-tiza/70 p-3">
													<dt className="text-xs text-worklyst-text-sub">
														Estado del agente
													</dt>
													<dd className="mt-2 text-sm font-medium text-worklyst-text">
														{task.agentStatus}
													</dd>
												</div>
											)}
										</dl>
										{(task.isOverdue || task.statusKey === "overdue") && (
											<p className="mt-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-700">
												La fecha límite de esta tarea ya pasó.
											</p>
										)}
									</section>
								</div>
							)}

							{saved && (
								<output className="mt-5 text-xs font-medium text-emerald-700">
									Cambios guardados.
								</output>
							)}
							{error && (
								<p
									role="alert"
									className="mt-5 rounded-lg border border-red-200 bg-red-50 px-3 py-2.5 text-sm text-red-700"
								>
									{error}
								</p>
							)}
						</div>

						{isEditing && (
							<footer className="flex justify-end gap-2 border-t border-worklyst-border bg-worklyst-surface px-5 py-4 sm:px-7">
								<Button
									variant="brand"
									type="button"
									disabled={pending}
									onClick={() => {
										setDraft(createTaskEditorDraft(task));
										onClearSaveFeedback();
										setIsEditing(false);
									}}
								>
									Cancelar
								</Button>
								<Button
									type="button"
									disabled={pending}
									onClick={() => {
										formRef.current?.requestSubmit();
									}}
									className="disabled:cursor-not-allowed disabled:opacity-60"
								>
									<Save aria-hidden="true" className="size-4" />
									{pending ? "Guardando..." : "Guardar cambios"}
								</Button>
							</footer>
						)}
					</motion.aside>
				</motion.div>
			)}
		</AnimatePresence>,
		document.body,
	);
}
