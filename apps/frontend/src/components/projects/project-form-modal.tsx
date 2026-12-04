// Modal único de crear/editar: formulario del proyecto con foco y trap propios.
import { X, Plus } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { Button } from "#/components/common/button";
import { Input } from "#/components/common/input";
import { Avatar } from "#/components/common/avatar";
import { useAuthStore } from "#/stores/auth-store";
import { searchUsers, type User } from "#/lib/user-api";
import {
	canSubmitProjectForm,
	initialProjectFormValues,
} from "#/lib/projects/project-form";
import type { Project, ProjectFormValues } from "#/lib/projects/types";

interface ProjectFormModalProps {
	open: boolean;
	mode: "create" | "edit";
	project?: Project | null;
	pending: boolean;
	error: string | null;
	onSubmit: (values: ProjectFormValues) => void;
	onClose: () => void;
}

const FOCUSABLE_SELECTOR =
	'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

export function ProjectFormModal({
	open,
	mode,
	project,
	pending: _pending,
	error,
	onSubmit,
	onClose,
}: ProjectFormModalProps) {
	const panelRef = useRef<HTMLDivElement>(null);
	const triggerRef = useRef<HTMLElement | null>(null);
	const onCloseRef = useRef(onClose);
	onCloseRef.current = onClose;

	const currentUser = useAuthStore((state) => state.user);

	const [currentStep, setCurrentStep] = useState(1);
	const [values, setValues] = useState<ProjectFormValues>(() =>
		initialProjectFormValues(project ?? undefined),
	);
	const [nameTouched, setNameTouched] = useState(false);

	// Estado para miembros
	const [selectedMembers, setSelectedMembers] = useState<User[]>([]);
	const [searchQuery, setSearchQuery] = useState("");
	const [searchResults, setSearchResults] = useState<User[]>([]);
	const [isSearching, setIsSearching] = useState(false);

	// Efecto para resetear estados al abrir/cerrar el modal
	useEffect(() => {
		if (!open) return;
		setValues(initialProjectFormValues(project ?? undefined));
		setNameTouched(false);
		setCurrentStep(1);
		setSelectedMembers([]);
		setSearchQuery("");
		setSearchResults([]);
	}, [open, project]);

	// Efecto para buscar usuarios con debounce
	useEffect(() => {
		if (!searchQuery || searchQuery.trim() === "") {
			setSearchResults([]);
			return;
		}

		const timer = setTimeout(async () => {
			setIsSearching(true);
			try {
				const users = await searchUsers(searchQuery.trim());
				// Filtrar usuarios ya seleccionados y el usuario actual
				const filtered = users.filter(
					(user) =>
						user.id !== currentUser?.id &&
						!selectedMembers.some((member) => member.id === user.id),
				);
				setSearchResults(filtered);
			} catch (error) {
				console.error("Error searching users:", error);
				setSearchResults([]);
			} finally {
				setIsSearching(false);
			}
		}, 300);

		return () => clearTimeout(timer);
	}, [searchQuery, currentUser?.id, selectedMembers]);

	// Manejadores para miembros
	const handleAddMember = (user: User) => {
		setSelectedMembers((prev) => [...prev, user]);
		setSearchQuery("");
		setSearchResults([]);
	};

	const handleRemoveMember = (userId: string) => {
		setSelectedMembers((prev) => prev.filter((member) => member.id !== userId));
	};

	// Manejadores de navegación
	const handleNextStep = () => {
		if (nameTouched && !canSubmitProjectForm(values.nombre)) return;
		setCurrentStep(2);
	};

	const handlePreviousStep = () => {
		setCurrentStep(1);
	};

	const handleSubmit = () => {
		if (!canSubmitProjectForm(values.nombre)) return;
		// Preparar datos con miembros
		const memberIds = selectedMembers.map((m) => m.id);
		onSubmit({ ...values, memberIds });
	};

	useEffect(() => {
		if (!open) return;

		triggerRef.current = document.activeElement as HTMLElement | null;
		panelRef.current?.querySelector<HTMLElement>(FOCUSABLE_SELECTOR)?.focus();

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

			if (event.shiftKey) {
				if (active === first || active === panel) {
					event.preventDefault();
					last.focus();
				}
			} else if (active === last) {
				event.preventDefault();
				first.focus();
			}
		};

		document.addEventListener("keydown", handleKeyDown);
		return () => {
			document.removeEventListener("keydown", handleKeyDown);
			const trigger = triggerRef.current;
			if (trigger?.isConnected) {
				trigger.focus();
			}
			triggerRef.current = null;
		};
	}, [open]);

	if (!open) return null;

	const title = mode === "create" ? "Nuevo proyecto" : "Editar proyecto";

	return (
		<div className="fixed inset-0 z-50 flex items-center justify-center p-4">
			<button
				type="button"
				aria-label="Cerrar modal"
				tabIndex={-1}
				data-testid="project-form-overlay"
				onClick={onClose}
				className="anim-fade absolute inset-0 cursor-default bg-slate-900/40 backdrop-blur-sm"
			/>

			<div
				ref={panelRef}
				role="dialog"
				aria-modal="true"
				aria-label={title}
				tabIndex={-1}
				// Los modales no están anclados a un trigger: entrada centrada.
				className="anim-modal relative flex max-h-[90vh] w-full max-w-lg flex-col overflow-y-auto rounded-xl border border-worklyst-border bg-worklyst-surface shadow-xl outline-none"
			>
				<header className="relative flex flex-col gap-2 px-5 py-4">
					<button
						type="button"
						onClick={onClose}
						className="absolute top-4 right-4 flex h-8 w-8 items-center justify-center rounded-md text-worklyst-text-sub hover:bg-worklyst-border hover:text-worklyst-text"
					>
						<X className="h-4 w-4" />
					</button>
					<div className="flex items-center justify-between">
						<h2 className="text-base font-bold text-worklyst-text">{title}</h2>
					</div>
					<p className="text-xs text-worklyst-text-sub">
						Paso {currentStep} de 2 · {currentStep === 1 ? "Detalles" : "Miembros"}
					</p>
					<div className="h-1 w-full overflow-hidden rounded-full bg-worklyst-tiza-bg">
						<div
							className="h-full bg-primary-500 transition-all duration-300"
							style={{ width: currentStep === 1 ? "50%" : "100%" }}
						/>
					</div>
				</header>

				{currentStep === 1 ? (
					<div className="flex flex-col gap-5 p-5">
						<Input
							label="Nombre"
							value={values.nombre}
							placeholder="Nombre del proyecto"
							aria-invalid={nameTouched && !canSubmitProjectForm(values.nombre) || undefined}
							error={nameTouched && !canSubmitProjectForm(values.nombre) ? "El nombre es obligatorio" : undefined}
							onChange={(event) => {
								setNameTouched(true);
								setValues((current) => ({
									...current,
									nombre: event.target.value,
								}));
							}}
							onBlur={() => setNameTouched(true)}
							className="[&_.text-xs]:text-[11px] [&_.text-xs]:font-medium [&_.text-xs]:normal-case [&_.text-xs]:tracking-normal [&_input]:text-[13px] [&_input]:py-2.5"
						/>

						<div className="flex flex-col gap-1.5">
							<div className="flex items-center justify-between">
								<label
									htmlFor="project-description"
									className="text-[11px] font-medium text-worklyst-text"
								>
									Descripción
								</label>
								<button
									type="button"
									className="flex items-center gap-1 text-xs font-medium text-primary-600 hover:text-primary-700"
								>
									<svg
										width="14"
										height="14"
										viewBox="0 0 24 24"
										fill="none"
										stroke="currentColor"
										strokeWidth="2"
										strokeLinecap="round"
										strokeLinejoin="round"
									>
										<path d="M12 2l2.4 7.4H22l-6.2 4.5 2.4 7.4L12 16.8l-6.2 4.5 2.4-7.4L2 9.4h7.6z" />
									</svg>
									Generar con IA
								</button>
							</div>
							<textarea
								id="project-description"
								rows={3}
								value={values.descripcion}
								placeholder="Descripción del proyecto (opcional)"
								onChange={(event) =>
									setValues((current) => ({
										...current,
										descripcion: event.target.value,
									}))
								}
								className="w-full resize-none rounded-lg border border-worklyst-border bg-white px-3 py-2.5 text-[13px] text-worklyst-text placeholder:text-worklyst-text-sub transition-all focus:border-transparent focus:ring-2 focus:ring-primary-500 focus:outline-none md:py-2"
							/>
						</div>

						{error && (
							<div
								role="alert"
								className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-600"
							>
								{error}
							</div>
						)}

						<div className="flex items-center justify-between">
							<Button
								variant="brand"
								onClick={onClose}
								className="disabled:cursor-not-allowed disabled:opacity-60"
							>
								Cancelar
							</Button>
							<Button
								type="button"
								onClick={handleNextStep}
								disabled={!canSubmitProjectForm(values.nombre)}
								className="disabled:cursor-not-allowed disabled:opacity-60"
							>
								Siguiente
							</Button>
						</div>
					</div>
				) : (
					<div className="flex flex-col gap-5 p-5">
						{/* Búsqueda de usuarios */}
						<div className="flex flex-col gap-1.5">
							<label
								htmlFor="user-search"
								className="text-[11px] font-medium text-worklyst-text"
							>
								Buscar Personas
							</label>
							<div className="relative">
								<input
									id="user-search"
									type="text"
									value={searchQuery}
									onChange={(e) => setSearchQuery(e.target.value)}
									placeholder="Buscar por nombre o correo..."
									className="w-full rounded-lg border border-worklyst-border bg-white px-3 py-2.5 pr-10 text-[13px] text-worklyst-text placeholder:text-worklyst-text-sub transition-all focus:border-transparent focus:ring-2 focus:ring-primary-500 focus:outline-none"
								/>
								{isSearching && (
									<div className="absolute right-3 top-1/2 -translate-y-1/2">
										<div className="h-4 w-4 animate-spin rounded-full border-2 border-primary-500 border-t-transparent" />
									</div>
								)}
							</div>

							{/* Resultados de búsqueda */}
							{searchResults.length > 0 && (
								<div className="mt-2 max-h-40 overflow-y-auto rounded-lg border border-worklyst-border bg-white">
									{searchResults.map((user) => (
										<button
											key={user.id}
											type="button"
											onClick={() => handleAddMember(user)}
											className="flex w-full items-center gap-3 px-3 py-2 text-left hover:bg-worklyst-tiza-bg"
										>
											<Avatar name={user.nombre} size="sm" />
											<div className="flex-1 min-w-0">
												<p className="text-sm font-medium text-worklyst-text truncate">
													{user.nombre}
												</p>
												<p className="text-xs text-worklyst-text-sub truncate">
													{user.email}
												</p>
											</div>
											<Plus className="h-4 w-4 text-primary-600" />
										</button>
									))}
								</div>
							)}
						</div>

						{/* Miembros del proyecto */}
						<div className="flex flex-col gap-1.5">
							<label className="text-[11px] font-medium text-worklyst-text">
								Miembros del Proyecto
							</label>
							<div className="flex flex-col gap-2 rounded-lg border border-worklyst-border bg-white p-3">
								{/* Usuario actual (propietario) */}
								{currentUser && (
									<div className="flex items-center gap-3">
										<Avatar name={currentUser.nombre || currentUser.email} size="sm" />
										<div className="flex-1 min-w-0">
											<p className="text-sm font-medium text-worklyst-text truncate">
												{currentUser.nombre || currentUser.email}
											</p>
											<p className="text-xs text-worklyst-text-sub truncate">
												{currentUser.email}
											</p>
										</div>
										<span className="text-xs font-medium text-primary-600">
											Tú · Propietario
										</span>
									</div>
								)}

								{/* Miembros seleccionados */}
								{selectedMembers.map((member) => (
									<div key={member.id} className="flex items-center gap-3">
										<Avatar name={member.nombre} size="sm" />
										<div className="flex-1 min-w-0">
											<p className="text-sm font-medium text-worklyst-text truncate">
												{member.nombre}
											</p>
											<p className="text-xs text-worklyst-text-sub truncate">
												{member.email}
											</p>
										</div>
										<button
											type="button"
											onClick={() => handleRemoveMember(member.id)}
											className="text-xs text-red-600 hover:text-red-700"
										>
											Quitar
										</button>
									</div>
								))}

								{selectedMembers.length === 0 && (
									<p className="text-xs text-worklyst-text-sub text-center py-2">
										Aún no has agregado miembros
									</p>
								)}
							</div>
						</div>

						{error && (
							<div
								role="alert"
								className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-600"
							>
								{error}
							</div>
						)}

						<div className="flex items-center justify-between">
							<Button variant="brand" onClick={handlePreviousStep}>
								Atrás
							</Button>
							<Button
								type="button"
								onClick={handleSubmit}
								className="bg-primary-600 hover:bg-primary-700"
							>
								Crear Proyecto
							</Button>
						</div>
					</div>
				)}
			</div>
		</div>
	);
}
