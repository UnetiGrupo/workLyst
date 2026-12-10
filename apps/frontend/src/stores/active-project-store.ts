// Store mínimo del proyecto abierto actualmente: alimenta el indicador
// jerárquico de subruta en la sidebar sin duplicar el fetch del tablero.
import { create } from "zustand";

/** Proyecto abierto actualmente: alimenta el indicador de subruta en la sidebar. */
export interface ActiveProject {
	id: string;
	nombre: string;
}

interface ActiveProjectState {
	activeProject: ActiveProject | null;
	/** Escribe el proyecto activo; `null` lo limpia (al salir del detalle). */
	setActiveProject: (project: ActiveProject | null) => void;
}

export const useActiveProjectStore = create<ActiveProjectState>((set) => ({
	activeProject: null,
	setActiveProject: (project) => set({ activeProject: project }),
}));
