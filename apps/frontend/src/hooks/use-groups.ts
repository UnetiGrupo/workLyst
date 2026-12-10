import { useCallback, useEffect, useRef, useState } from "react";

import {
	type GroupsService,
	groupsService,
	toGroupsError,
} from "#/lib/groups/groups-api";
import type { Group, GroupFormValues } from "#/lib/groups/types";

// Único punto de orquestación de la vista de grupos: carga del listado y creación.

export type GroupListStatus = "loading" | "ready" | "error";

export interface UseGroupsResult {
	groups: Group[];
	listStatus: GroupListStatus;
	listError: string | null;
	load: () => Promise<void>;

	createPending: boolean;
	createError: string | null;
	/**
	 * Crea el grupo y refresca el listado (para contadores reales).
	 * Devuelve `true` solo si la creación terminó sin error, de modo que la
	 * vista pueda cerrar el modal conservando el formulario cuando falla.
	 */
	createGroup: (
		values: GroupFormValues,
		memberIds?: string[],
	) => Promise<boolean>;
	dismissCreateError: () => void;
}

export function useGroups(
	service: GroupsService = groupsService,
): UseGroupsResult {
	const [groups, setGroups] = useState<Group[]>([]);
	const [listStatus, setListStatus] = useState<GroupListStatus>("loading");
	const [listError, setListError] = useState<string | null>(null);

	const [createPending, setCreatePending] = useState(false);
	const [createError, setCreateError] = useState<string | null>(null);

	// Anti-carreras: solo la última petición en vuelo puede escribir estado.
	const requestIdRef = useRef(0);
	// Load-once por montaje: StrictMode no debe disparar dos cargas.
	const loadedRef = useRef(false);

	const load = useCallback(async () => {
		const requestId = requestIdRef.current + 1;
		requestIdRef.current = requestId;
		setListStatus("loading");
		setListError(null);
		try {
			const data = await service.list();
			if (requestId !== requestIdRef.current) {
				return;
			}
			setGroups(data);
			setListStatus("ready");
		} catch (error) {
			if (requestId !== requestIdRef.current) {
				return;
			}
			setListError(toGroupsError(error).message);
			setListStatus("error");
		}
	}, [service]);

	useEffect(() => {
		if (loadedRef.current) {
			return;
		}
		loadedRef.current = true;
		void load();
	}, [load]);

	const createGroup = useCallback(
		async (values: GroupFormValues, memberIds?: string[]): Promise<boolean> => {
			setCreatePending(true);
			setCreateError(null);
			try {
				await service.create({
					nombre: values.nombre.trim(),
					descripcion: values.descripcion.trim(),
					memberIds,
				});
				// Refetch del listado: el grupo recién creado llega con contadores reales.
				await load();
				return true;
			} catch (error) {
				// El error se expone en el modal; no se relanza para no reventar la vista.
				setCreateError(toGroupsError(error).message);
				return false;
			} finally {
				setCreatePending(false);
			}
		},
		[service, load],
	);

	const dismissCreateError = useCallback(() => setCreateError(null), []);

	return {
		groups,
		listStatus,
		listError,
		load,
		createPending,
		createError,
		createGroup,
		dismissCreateError,
	};
}
