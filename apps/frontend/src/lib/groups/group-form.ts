import { z } from "zod";

import type { GroupFormValues } from "#/lib/groups/types";

// Validación Zod del formulario de grupos (borde de form) y helpers derivados.

/** Esquema del formulario de crear grupo: nombre con contenido, descripción libre. */
export const GroupFormSchema = z.object({
	nombre: z.string().trim().min(1),
	descripcion: z.string(),
});

/** El formulario es enviable cuando pasa el esquema completo. */
export function canSubmitGroupForm(values: GroupFormValues): boolean {
	return GroupFormSchema.safeParse(values).success;
}
