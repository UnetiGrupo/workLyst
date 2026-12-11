import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { subscribeAgentDataChanged } from "#/lib/agent/agent-data-events";
import { filterProjects } from "#/lib/projects/project-filters";
import { canSubmitProjectForm } from "#/lib/projects/project-form";
import {
	type ProjectsService,
	projectsService,
	toProjectsError,
} from "#/lib/projects/projects-api";
import type {
	Project,
	ProjectFilters,
	ProjectFormValues,
	ProjectStatus,
} from "#/lib/projects/types";

// Único punto de orquestación de la vista: carga, filtros, overlays y mutaciones.

export type ProjectListStatus = "loading" | "ready" | "error";

export interface ProjectModalState {
	mode: "create" | "edit";
	project: Project | null;
}

export interface ProjectConfirmState {
	action: "finish" | "delete";
	project: Project;
}

export interface UseProjectsResult {
	listStatus: ProjectListStatus;
	listError: string | null;
	load: () => Promise<void>;
	/** Refetch silencioso: actualiza `projects` sin pasar por el estado de carga. */
	refresh: () => Promise<void>;

	projects: Project[];
	visibleProjects: Project[];
	isEmpty: boolean;
	hasNoResults: boolean;

	filters: ProjectFilters;
	setSearch: (search: string) => void;
	setStatus: (status: ProjectFilters["status"]) => void;
	activeRefinementCount: number;
	clearFilters: () => void;

	drawerOpen: boolean;
	openDrawer: () => void;
	closeDrawer: () => void;

	modal: ProjectModalState | null;
	openCreateModal: () => void;
	openEditModal: (project: Project) => void;
	closeModal: () => void;

	confirm: ProjectConfirmState | null;
	openFinishConfirm: (project: Project) => void;
	openDeleteConfirm: (project: Project) => void;
	closeConfirm: () => void;

	formPending: boolean;
	formError: string | null;
	submitForm: (values: ProjectFormValues) => Promise<void>;

	confirmPending: boolean;
	confirmError: string | null;
	confirmAction: () => Promise<void>;
}

const INITIAL_FILTERS: ProjectFilters = {
	search: "",
	status: "todos",
};

export function useProjects(
	service: ProjectsService = projectsService,
): UseProjectsResult {
	const [projects, setProjects] = useState<Project[]>([]);
	const [listStatus, setListStatus] = useState<ProjectListStatus>("loading");
	const [listError, setListError] = useState<string | null>(null);

	const [filters, setFilters] = useState<ProjectFilters>(INITIAL_FILTERS);

	const [drawerOpen, setDrawerOpen] = useState(false);
	const [modal, setModal] = useState<ProjectModalState | null>(null);
	const [confirm, setConfirm] = useState<ProjectConfirmState | null>(null);

	const [formPending, setFormPending] = useState(false);
	const [formError, setFormError] = useState<string | null>(null);
	const [confirmPending, setConfirmPending] = useState(false);
	const [confirmError, setConfirmError] = useState<string | null>(null);

	const requestIdRef = useRef(0);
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
			setProjects(data);
			setListStatus("ready");
		} catch (error) {
			if (requestId !== requestIdRef.current) {
				return;
			}
			setListError(toProjectsError(error).message);
			setListStatus("error");
		}
	}, [service]);

	// Refresco silencioso para cuando la vista vuelve de una subruta: el listado
	// sigue visible con sus datos actuales y los valores se intercambian al llegar
	// la respuesta. Si falla, se conservan los datos vigentes (sin estado de error).
	const refresh = useCallback(async () => {
		const requestId = requestIdRef.current + 1;
		requestIdRef.current = requestId;
		try {
			const data = await service.list();
			if (requestId !== requestIdRef.current) {
				return;
			}
			setProjects(data);
		} catch {
			// Silencioso a propósito: el usuario conserva la vista actual.
		}
	}, [service]);

	useEffect(() => {
		if (loadedRef.current) {
			return;
		}
		loadedRef.current = true;
		void load();
	}, [load]);

	// El agente modificó proyectos: refresco silencioso del listado.
	useEffect(() => subscribeAgentDataChanged(() => void refresh()), [refresh]);

	const visibleProjects = useMemo(
		() => filterProjects(projects, filters),
		[projects, filters],
	);

	const setSearch = useCallback(
		(search: string) => setFilters((current) => ({ ...current, search })),
		[],
	);
	const setStatus = useCallback(
		(status: ProjectFilters["status"]) =>
			setFilters((current) => ({ ...current, status })),
		[],
	);
	const clearFilters = useCallback(() => setFilters(INITIAL_FILTERS), []);

	const activeRefinementCount = filters.status === "todos" ? 0 : 1;

	const openDrawer = useCallback(() => setDrawerOpen(true), []);
	const closeDrawer = useCallback(() => setDrawerOpen(false), []);

	const openCreateModal = useCallback(() => {
		setFormError(null);
		setModal({ mode: "create", project: null });
	}, []);
	const openEditModal = useCallback((project: Project) => {
		setFormError(null);
		setModal({ mode: "edit", project });
	}, []);
	const closeModal = useCallback(() => {
		setModal(null);
		setFormError(null);
	}, []);

	const openFinishConfirm = useCallback((project: Project) => {
		setConfirmError(null);
		setConfirm({ action: "finish", project });
	}, []);
	const openDeleteConfirm = useCallback((project: Project) => {
		setConfirmError(null);
		setConfirm({ action: "delete", project });
	}, []);
	const closeConfirm = useCallback(() => {
		setConfirm(null);
		setConfirmError(null);
	}, []);

	const submitForm = useCallback(
		async (values: ProjectFormValues) => {
			if (!canSubmitProjectForm(values.nombre)) {
				return;
			}
			const target = modal;
			setFormPending(true);
			setFormError(null);
			try {
				if (target?.mode === "edit" && target.project) {
					// La edición solo devuelve `{ mensaje }`: se refleja en local.
					await service.update(target.project.id, {
						nombre: values.nombre,
						descripcion: values.descripcion,
					});
					setProjects((current) =>
						current.map((item) =>
							item.id === target.project?.id ? { ...item, ...values } : item,
						),
					);
				} else {
					const created = await service.create({
						nombre: values.nombre,
						descripcion: values.descripcion,
						grupoId: values.grupoId ?? undefined,
						memberIds: values.memberIds,
					});
					setProjects((current) => [...current, created]);
				}
				setModal(null);
			} catch (error) {
				setFormError(toProjectsError(error).message);
			} finally {
				setFormPending(false);
			}
		},
		[service, modal],
	);

	const confirmAction = useCallback(async () => {
		const target = confirm;
		if (!target) {
			return;
		}
		setConfirmPending(true);
		setConfirmError(null);
		try {
			if (target.action === "finish") {
				await service.finish(target.project.id);
				// La finalización solo devuelve `{ mensaje }`: estado en local.
				const finishedEstado: ProjectStatus = "finished";
				setProjects((current) =>
					current.map((item) =>
						item.id === target.project.id
							? { ...item, estado: finishedEstado }
							: item,
					),
				);
			} else {
				await service.remove(target.project.id);
				setProjects((current) =>
					current.filter((item) => item.id !== target.project.id),
				);
			}
			setConfirm(null);
		} catch (error) {
			setConfirmError(toProjectsError(error).message);
		} finally {
			setConfirmPending(false);
		}
	}, [service, confirm]);

	const isEmpty = projects.length === 0;
	const hasNoResults = !isEmpty && visibleProjects.length === 0;

	return {
		listStatus,
		listError,
		load,
		refresh,
		projects,
		visibleProjects,
		isEmpty,
		hasNoResults,
		filters,
		setSearch,
		setStatus,
		activeRefinementCount,
		clearFilters,
		drawerOpen,
		openDrawer,
		closeDrawer,
		modal,
		openCreateModal,
		openEditModal,
		closeModal,
		confirm,
		openFinishConfirm,
		openDeleteConfirm,
		closeConfirm,
		formPending,
		formError,
		submitForm,
		confirmPending,
		confirmError,
		confirmAction,
	};
}
