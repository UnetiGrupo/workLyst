import { describe, expect, it } from "vitest";

import { formatDueDate } from "#/lib/tasks/format-date";

// «Hoy» fijo para el día local: mediodía, para que los cálculos no crucen
// la medianoche ni en zonas horarias negativas.
const TODAY = new Date(2026, 5, 15, 12, 0, 0);

function dayFromToday(offset: number): string {
	const date = new Date(2026, 5, 15 + offset, 12, 0, 0);
	const year = date.getFullYear();
	const month = String(date.getMonth() + 1).padStart(2, "0");
	const day = String(date.getDate()).padStart(2, "0");
	return `${year}-${month}-${day}`;
}

describe("formatDueDate", () => {
	it.each([
		[0, "hoy"],
		[1, "mañana"],
		[-1, "ayer"],
		[2, "en 2 días"],
		[6, "en 6 días"],
		[-2, "hace 2 días"],
		[-6, "hace 6 días"],
	])('formats an offset of %i days as "%s"', (offset, expected) => {
		expect(formatDueDate(dayFromToday(offset), TODAY)).toBe(expected);
	});

	it("formats the 7-day boundary as a long date", () => {
		expect(formatDueDate(dayFromToday(7), TODAY)).toBe("22 Jun 2026");
		expect(formatDueDate(dayFromToday(-7), TODAY)).toBe("8 Jun 2026");
	});

	it("formats a far date as DD MMM YYYY with Spanish months", () => {
		expect(formatDueDate("2026-12-15", TODAY)).toBe("15 Dic 2026");
		expect(formatDueDate("2026-01-02", TODAY)).toBe("2 Ene 2026");
		expect(formatDueDate("2027-03-09", TODAY)).toBe("9 Mar 2027");
	});

	it("treats a date-only value in local time, not UTC", () => {
		// Mismo día local aunque TODAY tenga horas acumuladas.
		expect(formatDueDate("2026-06-15", TODAY)).toBe("hoy");
	});

	it("returns the original text when the date is invalid", () => {
		expect(formatDueDate("no-es-una-fecha", TODAY)).toBe("no-es-una-fecha");
	});
});
