// Select personalizado: mismo lenguaje visual que Input pero con opciones
// desplegables, navegación por teclado y cierre al pulsar fuera.
import { Check, ChevronDown } from "lucide-react";
import {
	type KeyboardEvent as ReactKeyboardEvent,
	useCallback,
	useEffect,
	useId,
	useRef,
	useState,
} from "react";

/** Opción del Select: valor técnico y etiqueta visible. */
export interface SelectOption {
	value: string;
	label: string;
}

interface SelectProps {
	/** Etiqueta visible del control. */
	label: string;
	/** Valor seleccionado o `null` cuando aún no hay elección. */
	value: string | null;
	/** Opciones disponibles del desplegable. */
	options: SelectOption[];
	/** Se dispara al elegir una opción con clic o teclado. */
	onChange: (value: string) => void;
	/** Texto del gatillo sin valor seleccionado. */
	placeholder?: string;
	id?: string;
	disabled?: boolean;
	error?: string;
	className?: string;
}

export function Select({
	label,
	value,
	options,
	onChange,
	placeholder = "Selecciona una opción",
	id,
	disabled = false,
	error,
	className = "",
}: SelectProps) {
	const autoId = useId();
	const triggerId = id ?? `select-${autoId}`;
	const listboxId = `${triggerId}-listbox`;

	const rootRef = useRef<HTMLDivElement>(null);
	const optionRefs = useRef<(HTMLDivElement | null)[]>([]);

	const [open, setOpen] = useState(false);
	const [highlightedIndex, setHighlightedIndex] = useState(-1);

	const selectedOption =
		options.find((option) => option.value === value) ?? null;

	// Al abrir, el foco virtual arranca en la opción seleccionada (o la primera).
	const openMenu = useCallback(() => {
		let next = options.findIndex((option) => option.value === value);
		if (next < 0 && options.length > 0) {
			next = 0;
		}
		setHighlightedIndex(next);
		setOpen(true);
	}, [options, value]);

	const commitOption = useCallback(
		(index: number) => {
			const option = options[index];
			if (option) {
				onChange(option.value);
			}
			setOpen(false);
		},
		[onChange, options],
	);

	// Cierre al pulsar fuera del control (pointer para navegador, mouse como
	// respaldo para entornos sin PointerEvent).
	useEffect(() => {
		if (!open) return;
		const handlePointerDown = (event: Event) => {
			if (!rootRef.current?.contains(event.target as Node)) {
				setOpen(false);
			}
		};
		document.addEventListener("pointerdown", handlePointerDown);
		document.addEventListener("mousedown", handlePointerDown);
		return () => {
			document.removeEventListener("pointerdown", handlePointerDown);
			document.removeEventListener("mousedown", handlePointerDown);
		};
	}, [open]);

	// El Escape se captura en document antes de que llegue a cualquier otro
	// diálogo (modales): cierra el desplegable sin cerrar el diálogo que lo
	// contiene. La fase captura gana siempre a los listeners de burbuja.
	useEffect(() => {
		if (!open) return;
		const handleKeyDown = (event: KeyboardEvent) => {
			if (event.key !== "Escape") return;
			event.preventDefault();
			event.stopImmediatePropagation();
			setOpen(false);
		};
		document.addEventListener("keydown", handleKeyDown, true);
		return () => document.removeEventListener("keydown", handleKeyDown, true);
	}, [open]);

	// La opción resaltada permanece visible en listas largas.
	useEffect(() => {
		if (!open || highlightedIndex < 0) return;
		optionRefs.current[highlightedIndex]?.scrollIntoView?.({
			block: "nearest",
		});
	}, [open, highlightedIndex]);

	const handleTriggerKeyDown = (
		event: ReactKeyboardEvent<HTMLButtonElement>,
	): void => {
		if (disabled) return;
		switch (event.key) {
			case "ArrowDown":
				event.preventDefault();
				if (!open) {
					openMenu();
					return;
				}
				if (options.length > 0) {
					setHighlightedIndex((current) => (current + 1) % options.length);
				}
				return;
			case "ArrowUp":
				event.preventDefault();
				if (!open) {
					openMenu();
					return;
				}
				if (options.length > 0) {
					setHighlightedIndex((current) =>
						current <= 0 ? options.length - 1 : current - 1,
					);
				}
				return;
			case "Home":
				if (open && options.length > 0) {
					event.preventDefault();
					setHighlightedIndex(0);
				}
				return;
			case "End":
				if (open && options.length > 0) {
					event.preventDefault();
					setHighlightedIndex(options.length - 1);
				}
				return;
			case "Enter":
			case " ":
				// Abierto, el Enter/Espacio confirma la opción resaltada en lugar
				// de re-disparar el clic del botón.
				if (open) {
					event.preventDefault();
					commitOption(highlightedIndex);
				}
				return;
			case "Tab":
				setOpen(false);
				return;
			default:
				return;
		}
	};

	return (
		<div ref={rootRef} className={`flex flex-col gap-1.5 ${className}`}>
			<label
				htmlFor={triggerId}
				className="text-xs font-medium text-worklyst-text"
			>
				{label}
			</label>
			<div className="relative">
				<button
					type="button"
					id={triggerId}
					role="combobox"
					aria-haspopup="listbox"
					aria-expanded={open}
					aria-controls={open ? listboxId : undefined}
					aria-activedescendant={
						open && highlightedIndex >= 0
							? `${listboxId}-option-${highlightedIndex}`
							: undefined
					}
					disabled={disabled}
					onClick={open ? () => setOpen(false) : openMenu}
					onKeyDown={handleTriggerKeyDown}
					className={`flex w-full items-center justify-between gap-2 rounded-lg border bg-white px-3 py-2.5 text-left text-sm transition-all focus:ring-2 focus:ring-primary-500/20 focus:outline-none ${
						error
							? "border-red-500 focus:border-red-500"
							: "border-worklyst-border focus:border-primary-500"
					} ${disabled ? "cursor-not-allowed opacity-60" : "hover:border-primary-200"}`}
				>
					<span
						className={`truncate ${selectedOption ? "text-worklyst-text" : "text-worklyst-text-sub"}`}
					>
						{selectedOption?.label ?? placeholder}
					</span>
					<ChevronDown
						aria-hidden="true"
						className={`h-4 w-4 shrink-0 text-worklyst-text-sub transition-transform duration-200 ${open ? "rotate-180" : ""}`}
					/>
				</button>

				{open && (
					<div
						id={listboxId}
						role="listbox"
						aria-label={label}
						className="anim-pop absolute top-full right-0 left-0 z-10 mt-1.5 max-h-48 origin-top overflow-y-auto rounded-lg border border-worklyst-border bg-white py-1 shadow-lg"
					>
						{options.length === 0 ? (
							<p className="px-3 py-2 text-sm text-worklyst-text-sub">
								No hay opciones disponibles
							</p>
						) : (
							options.map((option, index) => {
								const isSelected = option.value === value;
								const isHighlighted = index === highlightedIndex;
								return (
									<div
										key={option.value}
										id={`${listboxId}-option-${index}`}
										ref={(element) => {
											optionRefs.current[index] = element;
										}}
										role="option"
										aria-selected={isSelected}
										tabIndex={-1}
										onClick={() => commitOption(index)}
										onKeyDown={(event) => {
											if (event.key === "Enter" || event.key === " ") {
												event.preventDefault();
												commitOption(index);
											}
										}}
										onMouseEnter={() => setHighlightedIndex(index)}
										className={`flex cursor-pointer items-center justify-between gap-2 px-3 py-2 text-sm ${
											isSelected
												? "bg-primary-50 font-medium text-primary-700"
												: isHighlighted
													? "bg-worklyst-tiza-bg text-worklyst-text"
													: "text-worklyst-text hover:bg-worklyst-tiza-bg"
										}`}
									>
										<span className="truncate">{option.label}</span>
										{isSelected && (
											<Check
												aria-hidden="true"
												className="size-3.5 shrink-0 text-primary-600"
											/>
										)}
									</div>
								);
							})
						)}
					</div>
				)}
			</div>
			{error && <span className="text-xs text-red-500">{error}</span>}
		</div>
	);
}
