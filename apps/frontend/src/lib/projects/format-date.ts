/** Formatea una fecha ISO a formato relativo (hace X tiempo) */
export function formatRelativeDate(isoDate: string): string {
	const date = new Date(isoDate);
	const now = new Date();
	const diffMs = now.getTime() - date.getTime();
	const diffSeconds = Math.floor(diffMs / 1000);
	const diffMinutes = Math.floor(diffSeconds / 60);
	const diffHours = Math.floor(diffMinutes / 60);
	const diffDays = Math.floor(diffHours / 24);
	const diffWeeks = Math.floor(diffDays / 7);
	const diffMonths = Math.floor(diffDays / 30);

	// Si es más de 1 mes, mostrar fecha exacta
	if (diffMonths >= 1) {
		return date.toLocaleDateString("es-ES", {
			day: "numeric",
			month: "short",
			year: date.getFullYear() !== now.getFullYear() ? "numeric" : undefined,
		});
	}

	if (diffWeeks >= 1) {
		return `hace ${diffWeeks} ${diffWeeks === 1 ? "semana" : "semanas"}`;
	}

	if (diffDays >= 1) {
		return `hace ${diffDays} ${diffDays === 1 ? "día" : "días"}`;
	}

	if (diffHours >= 1) {
		return `hace ${diffHours} ${diffHours === 1 ? "hora" : "horas"}`;
	}

	if (diffMinutes >= 1) {
		return `hace ${diffMinutes} ${diffMinutes === 1 ? "minuto" : "minutos"}`;
	}

	return "hace un momento";
}

/** Extrae las iniciales de un nombre completo (máximo 2) */
export function getInitials(name: string | undefined | null): string {
	if (!name) return "";
	const parts = name.trim().split(/\s+/);
	if (parts.length === 0 || !parts[0]) return "";
	if (parts.length === 1) return parts[0].charAt(0).toUpperCase();
	return (parts[0].charAt(0) + parts[parts.length - 1].charAt(0)).toUpperCase();
}
