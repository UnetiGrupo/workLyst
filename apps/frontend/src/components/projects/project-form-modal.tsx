// Modal único de crear/editar: formulario del proyecto con foco y trap propios.
import { Plus } from "lucide-react";
import { useEffect, useState } from "react";

import { Avatar } from "#/components/common/avatar";
import { Button } from "#/components/common/button";
import { Input } from "#/components/common/input";
import { Modal } from "#/components/common/modal";
import { groupsService } from "#/lib/groups/groups-api";
import type { Group } from "#/lib/groups/types";
import {
	canSubmitProjectForm,
	initialProjectFormValues,
} from "#/lib/projects/project-form";
import type { Project, ProjectFormValues } from "#/lib/projects/types";
import { searchUsers, type User } from "#/lib/user-api";
import { useAuthStore } from "#/stores/auth-store";

interface ProjectFormModalProps {
	open: boolean;
	mode: "create" | "edit";
	project?: Project | null;
	pending: boolean;
	error: string | null;
	onSubmit: (values: ProjectFormValues) => void;
	onClose: () => void;
}

export function ProjectFormModal({
	open,
	mode,
	project,
	pending,
	error,
	onSubmit,
	onClose,
}: ProjectFormModalProps) {
	const currentUser = useAuthStore((state) => state.user);

	const [currentStep, setCurrentStep] = useState(1);
	const [values, setValues] = useState<ProjectFormValues>(() =>
		initialProjectFormValues(project ?? undefined),
	);
	const [nameTouched, setNameTouched] = useState(false);

	// Grupos del usuario para vincular el proyecto (solo en creación).
	const [groups, setGroups] = useState<Group[]>([]);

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

	// Grupos del usuario para vincular el proyecto (solo en creación).
	// Si falla, el selector queda vacío y "Sin grupo" sigue disponible.
	useEffect(() => {
		if (!open || mode !== "create") {
			return;
		}
		let cancelled = false;
		groupsService
			.list()
			.then((available) => {
				if (!cancelled) setGroups(available);
			})
			.catch(() => {
				if (!cancelled) setGroups([]);
			});
		return () => {
			cancelled = true;
		};
	}, [open, mode]);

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
		if (pending || !canSubmitProjectForm(values.nombre)) return;
		// Preparar datos con miembros
		const memberIds = selectedMembers.map((m) => m.id);
		onSubmit({ ...values, memberIds });
	};

	const title = mode === "create" ? "Nuevo proyecto" : "Editar proyecto";
	const subtitle = `Paso ${currentStep} de 2 · ${currentStep === 1 ? "Detalles" : "Miembros"}`;
	const progressWidth = currentStep === 1 ? "50%" : "100%";

	return (
		<Modal open={open} title={title} subtitle={subtitle} onClose={onClose}>
			{/* Barra de progreso */}
			<div className="h-1 w-full overflow-hidden rounded-full bg-worklyst-tiza-bg">
				<div
					className="h-full bg-primary-500 transition-all duration-300"
					style={{ width: progressWidth }}
				/>
			</div>

			{currentStep === 1 ? (
				<>
					<Input
						label="Nombre"
						value={values.nombre}
						placeholder="Nombre del proyecto"
						aria-invalid={
							(nameTouched && !canSubmitProjectForm(values.nombre)) || undefined
						}
						error={
							nameTouched && !canSubmitProjectForm(values.nombre)
								? "El nombre es obligatorio"
								: undefined
						}
						onChange={(event) => {
							setNameTouched(true);
							setValues((current) => ({
								...current,
								nombre: event.target.value,
							}));
						}}
						onBlur={() => setNameTouched(true)}
					/>

					<div className="flex flex-col gap-1.5">
						<div className="flex items-center justify-between">
							<label
								htmlFor="project-description"
								className="text-xs font-medium text-worklyst-text"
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
									aria-label="Generar con IA"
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
							className="w-full resize-none rounded-lg border border-worklyst-border bg-white px-3 py-2.5 text-sm text-worklyst-text placeholder:text-worklyst-text-sub transition-all focus:border-transparent focus:ring-2 focus:ring-primary-500 focus:outline-none md:py-2"
						/>
					</div>

					{mode === "create" && (
						<div className="flex flex-col gap-1.5">
							<label
								htmlFor="project-group"
								className="text-xs font-medium text-worklyst-text"
							>
								Grupo
							</label>
							<select
								id="project-group"
								value={values.grupoId ?? ""}
								data-testid="project-group-select"
								onChange={(event) =>
									setValues((current) => ({
										...current,
										grupoId: event.target.value || null,
									}))
								}
								className="w-full rounded-lg border border-worklyst-border bg-white px-3 py-2.5 text-sm text-worklyst-text transition-all focus:border-transparent focus:ring-2 focus:ring-primary-500 focus:outline-none disabled:cursor-not-allowed"
							>
								<option value="">Sin grupo</option>
								{groups.map((group) => (
									<option key={group.id} value={group.id}>
										{group.nombre}
									</option>
								))}
							</select>
							{groups.length === 0 && (
								<p className="text-[11px] text-worklyst-text-sub">
									Crea un grupo en la sección Grupos para organizar tus
									proyectos.
								</p>
							)}
						</div>
					)}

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
				</>
			) : (
				<>
					{/* Búsqueda de usuarios */}
					<div className="flex flex-col gap-1.5">
						<label
							htmlFor="user-search"
							className="text-xs font-medium text-worklyst-text"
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
								className="w-full rounded-lg border border-worklyst-border bg-white px-3 py-2.5 pr-10 text-sm text-worklyst-text placeholder:text-worklyst-text-sub transition-all focus:border-transparent focus:ring-2 focus:ring-primary-500 focus:outline-none"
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
						<label
							htmlFor="project-members"
							className="text-xs font-medium text-worklyst-text"
						>
							Miembros del Proyecto
						</label>
						<div
							id="project-members"
							className="flex flex-col gap-2 rounded-lg border border-worklyst-border bg-white p-3"
						>
							{/* Usuario actual (propietario) */}
							{currentUser && (
								<div className="flex items-center gap-3">
									<Avatar
										name={currentUser.nombre || currentUser.email}
										size="sm"
									/>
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
						<Button
							variant="brand"
							onClick={handlePreviousStep}
							disabled={pending}
						>
							Atrás
						</Button>
						<Button
							type="button"
							onClick={handleSubmit}
							disabled={pending}
							className="bg-primary-600 hover:bg-primary-700 disabled:cursor-not-allowed disabled:opacity-60"
						>
							{pending
								? "Guardando..."
								: mode === "create"
									? "Crear proyecto"
									: "Guardar cambios"}
						</Button>
					</div>
				</>
			)}
		</Modal>
	);
}
