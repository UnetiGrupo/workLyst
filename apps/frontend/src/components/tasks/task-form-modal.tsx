// Modal de crear tarea: título, descripción y asignado con foco y trap propios.
import { Search, X } from "lucide-react";
import { useEffect, useState } from "react";
import { z } from "zod";

import { Avatar } from "#/components/common/avatar";
import { Button } from "#/components/common/button";
import { Input } from "#/components/common/input";
import { Modal } from "#/components/common/modal";

// Schema Zod para validación del formulario de tarea en el borde.
export const TaskFormSchema = z.object({
	titulo: z.string().min(1, "El título es obligatorio"),
	descripcion: z.string(),
	assignedTo: z.string().nullable(),
});

export type TaskFormValues = z.infer<typeof TaskFormSchema>;

interface TaskFormModalProps {
	open: boolean;
	projectName: string;
	projectStatus: string;
	members: Array<{ id: string; nombre: string; email?: string }>;
	pending: boolean;
	error: string | null;
	onSubmit: (values: TaskFormValues) => void;
	onClose: () => void;
}

export function TaskFormModal({
	open,
	projectName,
	projectStatus,
	members,
	pending,
	error,
	onSubmit,
	onClose,
}: TaskFormModalProps) {
	const [titulo, setTitulo] = useState("");
	const [descripcion, setDescripcion] = useState("");
	const [assignedTo, setAssignedTo] = useState<string | null>(null);
	const [searchQuery, setSearchQuery] = useState("");

	// Resetea el formulario cada vez que se abre el modal.
	useEffect(() => {
		if (!open) return;
		setTitulo("");
		setDescripcion("");
		setAssignedTo(null);
		setSearchQuery("");
	}, [open]);

	// Miembros filtrados por búsqueda: por nombre o email.
	const query = searchQuery.trim().toLowerCase();
	const filteredMembers = query
		? members.filter(
				(member) =>
					member.nombre.toLowerCase().includes(query) ||
					member.email?.toLowerCase().includes(query),
			)
		: members;

	const selectedMember = members.find((member) => member.id === assignedTo);
	const canSubmit = titulo.trim().length > 0 && !pending;

	const handleSubmit = () => {
		const values = {
			titulo: titulo.trim(),
			descripcion: descripcion.trim(),
			assignedTo,
		};
		const result = TaskFormSchema.safeParse(values);
		if (!result.success || !canSubmit) return;
		onSubmit(result.data);
	};

	const subtitle = `${projectName} · ${projectStatus}`;

	return (
		<Modal
			open={open}
			title="Nueva Tarea"
			subtitle={subtitle}
			onClose={onClose}
		>
			{/* Campo de título */}
			<Input
				label="Título"
				value={titulo}
				placeholder="¿Qué necesitas hacer?"
				onChange={(event) => setTitulo(event.target.value)}
			/>

			{/* Campo de descripción */}
			<div className="flex flex-col gap-1.5">
				<label
					htmlFor="task-description"
					className="text-xs font-medium text-worklyst-text"
				>
					Descripción
				</label>
				<textarea
					id="task-description"
					rows={3}
					value={descripcion}
					placeholder="Agrega más contexto sobre esta tarea (opcional)"
					onChange={(event) => setDescripcion(event.target.value)}
					className="w-full resize-none rounded-lg border border-worklyst-border bg-white px-3 py-2.5 text-sm text-worklyst-text placeholder:text-worklyst-text-sub transition-all focus:border-primary-500 focus:ring-2 focus:ring-primary-500/20 focus:outline-none"
				/>
			</div>

			{/* Asignado A: dropdown con buscador de miembros del proyecto */}
			<div className="flex flex-col gap-1.5">
				<label
					htmlFor="task-member-search"
					className="text-xs font-medium text-worklyst-text"
				>
					Asignado a
				</label>

				{selectedMember ? (
					// Selección activa: tarjeta con info del miembro y botón para limpiar.
					<div className="flex items-center gap-3 rounded-lg border border-worklyst-border bg-worklyst-tiza p-3">
						<Avatar name={selectedMember.nombre} size="sm" />
						<div className="min-w-0 flex-1">
							<p className="truncate text-sm font-medium text-worklyst-text">
								{selectedMember.nombre}
							</p>
							{selectedMember.email && (
								<p className="truncate text-xs text-worklyst-text-sub">
									{selectedMember.email}
								</p>
							)}
						</div>
						<button
							type="button"
							onClick={() => setAssignedTo(null)}
							className="flex h-6 w-6 items-center justify-center rounded-md text-worklyst-text-sub transition-colors hover:bg-worklyst-border hover:text-worklyst-text"
							aria-label="Limpiar selección"
						>
							<X className="h-3.5 w-3.5" />
						</button>
					</div>
				) : (
					<>
						<div className="relative">
							<input
								id="task-member-search"
								type="text"
								value={searchQuery}
								onChange={(event) => setSearchQuery(event.target.value)}
								placeholder="Buscar miembro por nombre o correo..."
								className="w-full rounded-lg border border-worklyst-border bg-white px-3 py-2.5 pr-9 text-sm text-worklyst-text placeholder:text-worklyst-text-sub transition-all focus:border-primary-500 focus:ring-2 focus:ring-primary-500/20 focus:outline-none"
							/>
							<Search className="pointer-events-none absolute top-1/2 right-3 h-4 w-4 -translate-y-1/2 text-worklyst-text-sub" />
						</div>

						{filteredMembers.length > 0 && (
							<div className="max-h-40 overflow-y-auto rounded-lg border border-worklyst-border bg-white">
								{filteredMembers.map((member, index) => (
									<button
										key={member.id}
										type="button"
										onClick={() => {
											setAssignedTo(member.id);
											setSearchQuery("");
										}}
										className={`flex w-full items-center gap-3 px-3 py-2 text-left transition-colors hover:bg-worklyst-tiza ${
											index !== filteredMembers.length - 1
												? "border-b border-worklyst-border"
												: ""
										}`}
									>
										<Avatar name={member.nombre} size="sm" />
										<div className="min-w-0 flex-1">
											<p className="truncate text-sm font-medium text-worklyst-text">
												{member.nombre}
											</p>
											{member.email && (
												<p className="truncate text-xs text-worklyst-text-sub">
													{member.email}
												</p>
											)}
										</div>
									</button>
								))}
							</div>
						)}

						{query && filteredMembers.length === 0 && (
							<p className="px-3 py-4 text-center text-xs text-worklyst-text-sub">
								Sin resultados
							</p>
						)}
					</>
				)}
			</div>

			{/* Error de validación o API */}
			{error && (
				<div
					role="alert"
					className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-600"
				>
					{error}
				</div>
			)}

			{/* Footer con botones separados */}
			<div className="flex items-center justify-between">
				<Button
					variant="brand"
					onClick={onClose}
					disabled={pending}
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
					Crear Tarea
				</Button>
			</div>
		</Modal>
	);
}
