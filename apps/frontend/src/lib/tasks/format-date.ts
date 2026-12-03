/** Helpers puros de formateo de fechas para el módulo de tareas. */

const MONTHS = [
	"Ene",
	"Feb",
	"Mar",
	"Abr",
	"May",
	"Jun",
	"Jul",
	"Ago",
	"Sep",
	"Oct",
	"Nov",
	"Dic",
] as const;

const DAY_MS = 24 * 60 * 60 * 1000;

/** Marca temporal del inicio del día local (sin hora). */
function startOfDay(date: Date): number {
	return new Date(
		date.getFullYear(),
		date.getMonth(),
		date.getDate(),
	).getTime();
}

/**
 * Interpreta una fecha del contrato. Si es solo fecha (`YYYY-MM-DD`) se lee en
 * horario local para evitar el desfase de UTC; si es inválida devuelve `null`.
 */
function parseDate(value: string): Date | null {
	const dateOnly = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
	if (dateOnly) {
		const date = new Date(
			Number(dateOnly[1]),
			Number(dateOnly[2]) - 1,
			Number(dateOnly[3]),
		);
		return Number.isNaN(date.getTime()) ? null : date;
	}

	const parsed = new Date(value);
	return Number.isNaN(parsed.getTime()) ? null : parsed;
}

/**
 * Formatea una fecha límite para su tarjeta: relativa a menos de 7 días
 * ("hoy", "mañana", "en 3 días", "ayer"…) y `DD MMM YYYY` en el resto.
 * Si la fecha es inválida devuelve el texto original sin alterar.
 */
export function formatDueDate(
	dateStr: string,
	today: Date = new Date(),
): string {
	const date = parseDate(dateStr);
	if (!date) {
		return dateStr;
	}

	const diffDays = Math.round((startOfDay(date) - startOfDay(today)) / DAY_MS);

	if (diffDays === 0) return "hoy";
	if (diffDays === 1) return "mañana";
	if (diffDays === -1) return "ayer";
	if (diffDays > 1 && diffDays < 7) return `en ${diffDays} días`;
	if (diffDays < -1 && diffDays > -7) return `hace ${Math.abs(diffDays)} días`;

	return `${date.getDate()} ${MONTHS[date.getMonth()]} ${date.getFullYear()}`;
}
