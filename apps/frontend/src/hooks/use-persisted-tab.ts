import { useCallback, useState } from "react";

/**
 * Estado React sincronizado con `localStorage` y validado contra una lista fija
 * de valores permitidos. Seguro en SSR o cuando `localStorage` no está disponible.
 */
export function usePersistedTab<T extends string>(
	key: string,
	defaultValue: T,
	allowedValues: readonly T[],
): [T, (next: T) => void] {
	const [value, setValue] = useState<T>(() => {
		try {
			const stored = globalThis.localStorage?.getItem(key);
			if (stored && allowedValues.includes(stored as T)) {
				return stored as T;
			}
		} catch {
			// Ignorar errores de lectura en localStorage (p. ej. navegación privada).
		}
		return defaultValue;
	});

	const setPersistedValue = useCallback(
		(next: T) => {
			if (!allowedValues.includes(next)) {
				return;
			}
			setValue(next);
			try {
				globalThis.localStorage?.setItem(key, next);
			} catch {
				// Ignorar errores de escritura en localStorage (cuota o permisos).
			}
		},
		[key, allowedValues],
	);

	return [value, setPersistedValue];
}
