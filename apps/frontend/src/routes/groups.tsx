import { createFileRoute, Navigate } from "@tanstack/react-router";
import { AlertTriangle, Plus, Users } from "lucide-react";
import { useState } from "react";

import { Button } from "#/components/common/button";
import { SearchBar } from "#/components/common/search-bar";
import { GroupCard } from "#/components/groups/group-card";
import { GroupFormModal } from "#/components/groups/group-form-modal";
import { useGroups } from "#/hooks/use-groups";
import type { GroupFormValues } from "#/lib/groups/types";
import { useAuthStore } from "#/stores/auth-store";

export const Route = createFileRoute("/groups")({ component: GroupsView });

const GRID_SKELETON_KEYS = ["a", "b", "c"];

/** Bloque gris de placeholder dentro de una tarjeta esqueleto. */
function SkeletonLine({ className }: { className: string }) {
	return (
		<div
			className={`animate-pulse rounded-lg bg-worklyst-border/60 ${className}`}
		/>
	);
}

function GridSkeleton() {
	return (
		<section
			aria-label="Cargando grupos"
			aria-busy="true"
			className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3"
		>
			{GRID_SKELETON_KEYS.map((key) => (
				<div
					key={key}
					className="flex flex-col gap-3 rounded-lg border border-worklyst-border bg-worklyst-surface p-5 shadow-xs"
				>
					<div className="flex items-center gap-3">
						<SkeletonLine className="h-10 w-10" />
						<div className="flex-1 space-y-2">
							<SkeletonLine className="h-4 w-2/3" />
							<SkeletonLine className="h-3 w-1/2" />
						</div>
					</div>
					<SkeletonLine className="h-3 w-full" />
					<SkeletonLine className="h-3 w-2/3" />
				</div>
			))}
		</section>
	);
}

function ListError({
	message,
	onRetry,
}: {
	message: string | null;
	onRetry: () => void;
}) {
	return (
		<div
			role="alert"
			className="flex flex-col items-center gap-3 rounded-lg border border-red-200 bg-red-50 px-6 py-10 text-center"
		>
			<AlertTriangle className="size-8 text-red-500" strokeWidth={1.5} />
			<p className="text-sm font-medium text-red-600">
				{message ?? "No pudimos cargar los grupos."}
			</p>
			<Button onClick={onRetry}>Reintentar</Button>
		</div>
	);
}

function EmptyGroups({ onCreate }: { onCreate: () => void }) {
	return (
		<div
			data-testid="empty-groups"
			className="anim-fade-up flex flex-col items-center gap-4 rounded-lg border border-dashed border-worklyst-border bg-worklyst-surface px-6 py-12 text-center"
		>
			<div className="flex size-12 items-center justify-center rounded-full bg-primary-100">
				<Users className="size-6 text-primary-600" strokeWidth={1.5} />
			</div>
			<div className="space-y-1">
				<p className="text-sm font-semibold text-worklyst-text">
					No hay grupos todavía
				</p>
				<p className="text-xs font-normal text-worklyst-text-sub">
					Crea tu primer grupo para organizar tus proyectos en equipo
				</p>
			</div>
			<Button onClick={onCreate}>Crear primer grupo</Button>
		</div>
	);
}

export function GroupsView() {
	const isGuest = useAuthStore((state) => state.status === "guest");

	const {
		groups,
		listStatus,
		listError,
		load,
		createPending,
		createError,
		createGroup,
		dismissCreateError,
	} = useGroups();

	const [modalOpen, setModalOpen] = useState(false);
	const [searchQuery, setSearchQuery] = useState("");

	// Filtrado client-side simple por nombre.
	const filteredGroups = groups.filter((group) =>
		group.nombre.toLowerCase().includes(searchQuery.trim().toLowerCase()),
	);
	const isEmpty = groups.length === 0;
	const hasNoResults = !isEmpty && filteredGroups.length === 0;

	const openModal = () => {
		dismissCreateError();
		setModalOpen(true);
	};

	const handleCreate = async (values: GroupFormValues, memberIds: string[]) => {
		// Solo se cierra si la creación terminó bien: en error el modal
		// conserva el formulario y muestra el mensaje del servicio.
		const created = await createGroup(values, memberIds);
		if (created) {
			setModalOpen(false);
		}
	};

	if (isGuest) {
		return <Navigate to="/auth/signin" />;
	}

	return (
		<div className="mx-auto w-full max-w-7xl px-4 py-4 font-display text-worklyst-text md:px-6 lg:px-8">
			<header className="flex items-start justify-between gap-4">
				<div className="flex flex-col gap-1">
					<h1 className="anim-fade-up text-2xl font-bold tracking-tight text-worklyst-text">
						Grupos
					</h1>
					<p
						style={{ animationDelay: "50ms" }}
						className="anim-fade-up text-xs font-normal text-worklyst-text-sub"
					>
						Organiza tus proyectos en grupos y colabora con tu equipo.
					</p>
				</div>
				<div className="flex items-center gap-3">
					<SearchBar
						searchQuery={searchQuery}
						setSearchQuery={setSearchQuery}
						placeholder="Buscar grupos..."
						className="h-10 w-96"
					/>
					<Button
						onClick={openModal}
						className="h-10 bg-primary-600 hover:bg-primary-700"
					>
						Nuevo grupo
					</Button>
				</div>
			</header>

			<div data-testid="groups-grid" className="mt-5">
				{listStatus === "loading" && <GridSkeleton />}

				{listStatus === "error" && (
					<ListError message={listError} onRetry={() => void load()} />
				)}

				{listStatus === "ready" && isEmpty && (
					<EmptyGroups onCreate={openModal} />
				)}

				{listStatus === "ready" && hasNoResults && (
					<p className="py-12 text-center text-sm text-worklyst-text-sub">
						No encontramos grupos con ese nombre.
					</p>
				)}

				{listStatus === "ready" && !isEmpty && !hasNoResults && (
					<div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
						{filteredGroups.map((group) => (
							<GroupCard key={group.id} group={group} />
						))}
					</div>
				)}
			</div>

			{/* Botón flotante de creación (solo móvil) */}
			<button
				type="button"
				onClick={openModal}
				className="fixed right-5 bottom-24 z-40 flex h-14 w-14 items-center justify-center rounded-2xl bg-primary-600 text-white shadow-lg shadow-primary-600/30 transition-all hover:bg-primary-700 active:scale-95 md:hidden"
				aria-label="Crear Grupo"
			>
				<Plus size={28} />
			</button>

			<GroupFormModal
				open={modalOpen}
				pending={createPending}
				error={createError}
				onSubmit={handleCreate}
				onClose={() => setModalOpen(false)}
			/>
		</div>
	);
}
