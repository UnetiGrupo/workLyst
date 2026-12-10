// Modal de crear grupo en un único paso: detalles + búsqueda de personas.
import { Plus } from "lucide-react";
import { useEffect, useState } from "react";

import { Avatar } from "#/components/common/avatar";
import { Button } from "#/components/common/button";
import { Input } from "#/components/common/input";
import { Modal } from "#/components/common/modal";
import { canSubmitGroupForm } from "#/lib/groups/group-form";
import type { GroupFormValues } from "#/lib/groups/types";
import { searchUsers, type User } from "#/lib/user-api";
import { useAuthStore } from "#/stores/auth-store";

interface GroupFormModalProps {
	open: boolean;
	pending: boolean;
	error: string | null;
	onSubmit: (values: GroupFormValues, memberIds: string[]) => void;
	onClose: () => void;
}

export function GroupFormModal({
	open,
	pending,
	error,
	onSubmit,
	onClose,
}: GroupFormModalProps) {
	const currentUser = useAuthStore((state) => state.user);

	const [nombre, setNombre] = useState("");
	const [descripcion, setDescripcion] = useState("");

	// Estado para miembros: mismo patrón que el modal de proyectos.
	const [selectedMembers, setSelectedMembers] = useState<User[]>([]);
	const [searchQuery, setSearchQuery] = useState("");
	const [searchResults, setSearchResults] = useState<User[]>([]);
	const [isSearching, setIsSearching] = useState(false);

	// Reset del formulario cada vez que el modal se abre.
	useEffect(() => {
		if (!open) return;
		setNombre("");
		setDescripcion("");
		setSelectedMembers([]);
		setSearchQuery("");
		setSearchResults([]);
	}, [open]);

	// Búsqueda de usuarios con debounce: filtra el usuario actual y ya elegidos.
	useEffect(() => {
		if (!searchQuery || searchQuery.trim() === "") {
			setSearchResults([]);
			return;
		}

		const timer = setTimeout(async () => {
			setIsSearching(true);
			try {
				const users = await searchUsers(searchQuery.trim());
				const filtered = users.filter(
					(user) =>
						user.id !== currentUser?.id &&
						!selectedMembers.some((member) => member.id === user.id),
				);
				setSearchResults(filtered);
			} catch (searchError) {
				console.error("Error searching users:", searchError);
				setSearchResults([]);
			} finally {
				setIsSearching(false);
			}
		}, 300);

		return () => clearTimeout(timer);
	}, [searchQuery, currentUser?.id, selectedMembers]);

	const handleAddMember = (user: User) => {
		setSelectedMembers((prev) => [...prev, user]);
		setSearchQuery("");
		setSearchResults([]);
	};

	const handleRemoveMember = (userId: string) => {
		setSelectedMembers((prev) => prev.filter((member) => member.id !== userId));
	};

	// El helper Zod decide si el formulario es enviable (borde de form).
	const canSubmit = canSubmitGroupForm({ nombre, descripcion }) && !pending;

	const handleSubmit = () => {
		if (!canSubmit) return;
		onSubmit(
			{ nombre: nombre.trim(), descripcion: descripcion.trim() },
			selectedMembers.map((member) => member.id),
		);
	};

	return (
		<Modal
			open={open}
			title="Nuevo grupo"
			subtitle="Ponle nombre, descríbelo y agrega a tu equipo."
			onClose={onClose}
		>
			<div data-testid="group-form-modal" className="flex flex-col gap-5">
				<Input
					label="Nombre"
					value={nombre}
					placeholder="Nombre del grupo"
					onChange={(event) => setNombre(event.target.value)}
				/>

				<div className="flex flex-col gap-1.5">
					<label
						htmlFor="group-description"
						className="text-xs font-medium text-worklyst-text"
					>
						Descripción
					</label>
					<textarea
						id="group-description"
						rows={3}
						value={descripcion}
						placeholder="Descripción del grupo (opcional)"
						onChange={(event) => setDescripcion(event.target.value)}
						className="w-full resize-none rounded-lg border border-worklyst-border bg-white px-3 py-2.5 text-sm text-worklyst-text placeholder:text-worklyst-text-sub transition-all focus:border-transparent focus:ring-2 focus:ring-primary-500 focus:outline-none md:py-2"
					/>
				</div>

				{/* Búsqueda de personas */}
				<div className="flex flex-col gap-1.5">
					<label
						htmlFor="group-user-search"
						className="text-xs font-medium text-worklyst-text"
					>
						Buscar Personas
					</label>
					<div className="relative">
						<input
							id="group-user-search"
							type="text"
							value={searchQuery}
							onChange={(event) => setSearchQuery(event.target.value)}
							placeholder="Buscar por nombre o correo..."
							className="w-full rounded-lg border border-worklyst-border bg-white px-3 py-2.5 pr-10 text-sm text-worklyst-text placeholder:text-worklyst-text-sub transition-all focus:border-transparent focus:ring-2 focus:ring-primary-500 focus:outline-none"
						/>
						{isSearching && (
							<div className="absolute top-1/2 right-3 -translate-y-1/2">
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
									<div className="min-w-0 flex-1">
										<p className="truncate text-sm font-medium text-worklyst-text">
											{user.nombre}
										</p>
										<p className="truncate text-xs text-worklyst-text-sub">
											{user.email}
										</p>
									</div>
									<Plus className="h-4 w-4 text-primary-600" />
								</button>
							))}
						</div>
					)}
				</div>

				{/* Miembros del grupo */}
				<div className="flex flex-col gap-1.5">
					<label
						htmlFor="group-members"
						className="text-xs font-medium text-worklyst-text"
					>
						Miembros del Grupo
					</label>
					<div
						id="group-members"
						className="flex flex-col gap-2 rounded-lg border border-worklyst-border bg-white p-3"
					>
						{/* Usuario actual (creador) */}
						{currentUser && (
							<div className="flex items-center gap-3">
								<Avatar
									name={currentUser.nombre || currentUser.email}
									size="sm"
								/>
								<div className="min-w-0 flex-1">
									<p className="truncate text-sm font-medium text-worklyst-text">
										{currentUser.nombre || currentUser.email}
									</p>
									<p className="truncate text-xs text-worklyst-text-sub">
										{currentUser.email}
									</p>
								</div>
								<span className="text-xs font-medium text-primary-600">
									Tú · Creador
								</span>
							</div>
						)}

						{/* Miembros seleccionados */}
						{selectedMembers.map((member) => (
							<div key={member.id} className="flex items-center gap-3">
								<Avatar name={member.nombre} size="sm" />
								<div className="min-w-0 flex-1">
									<p className="truncate text-sm font-medium text-worklyst-text">
										{member.nombre}
									</p>
									<p className="truncate text-xs text-worklyst-text-sub">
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
							<p className="py-2 text-center text-xs text-worklyst-text-sub">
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
						onClick={onClose}
						className="disabled:cursor-not-allowed disabled:opacity-60"
					>
						Cancelar
					</Button>
					<Button
						type="button"
						onClick={handleSubmit}
						disabled={!canSubmit}
						className="bg-primary-600 hover:bg-primary-700 disabled:cursor-not-allowed disabled:opacity-60"
					>
						{pending ? "Guardando..." : "Crear grupo"}
					</Button>
				</div>
			</div>
		</Modal>
	);
}
