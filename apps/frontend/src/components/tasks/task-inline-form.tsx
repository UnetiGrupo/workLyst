/** Formulario inline de creación de tarea dentro de una columna del tablero. */
import { type FormEvent, useEffect, useRef, useState } from "react";
import { z } from "zod";

import type { TaskStatusKey } from "#/lib/tasks/types";

/** Schema Zod para validar el título de la tarea. */
const TaskTitleSchema = z
	.string()
	.min(1, "El título es requerido")
	.max(255, "El título es demasiado largo")
	.transform((val) => val.trim());

interface TaskInlineFormProps {
	columnKey: TaskStatusKey;
	/** Enviar el título ya validado; lanza si el backend falla. */
	onSubmit: (title: string) => Promise<void>;
	/** Cerrar el form (Escape o click fuera); el padre lo desmonta. */
	onCancel: () => void;
}

export function TaskInlineForm({
	columnKey,
	onSubmit,
	onCancel,
}: TaskInlineFormProps) {
	const [title, setTitle] = useState("");
	const [error, setError] = useState<string | null>(null);
	const [isSubmitting, setIsSubmitting] = useState(false);
	const formRef = useRef<HTMLDivElement>(null);
	const inputRef = useRef<HTMLInputElement>(null);

	// Focus automático del input al abrir el form.
	useEffect(() => {
		inputRef.current?.focus();
	}, []);

	useEffect(() => {
		const handleEscape = (event: KeyboardEvent) => {
			if (event.key === "Escape") {
				onCancel();
			}
		};

		const handleClickOutside = (event: MouseEvent) => {
			if (formRef.current && !formRef.current.contains(event.target as Node)) {
				onCancel();
			}
		};

		document.addEventListener("keydown", handleEscape);
		document.addEventListener("mousedown", handleClickOutside);
		return () => {
			document.removeEventListener("keydown", handleEscape);
			document.removeEventListener("mousedown", handleClickOutside);
		};
	}, [onCancel]);

	const handleSubmit = async (event?: FormEvent) => {
		event?.preventDefault();

		const result = TaskTitleSchema.safeParse(title);
		if (!result.success) {
			setError(result.error.issues[0]?.message ?? "Título inválido");
			return;
		}

		const trimmedTitle = result.data;
		if (isSubmitting) return;

		setIsSubmitting(true);
		setError(null);
		try {
			await onSubmit(trimmedTitle);
			// El form se cierra cuando el padre resetea `activeFormColumn`.
			// Se resetea el estado para permitir otro intento si el padre no desmonta.
			setIsSubmitting(false);
		} catch {
			// El toast de error lo muestra el hook; se rehabilita el form.
			setIsSubmitting(false);
		}
	};

	const isDisabled = isSubmitting;

	return (
		<div
			ref={formRef}
			data-testid="task-inline-form"
			data-column-key={columnKey}
			className="anim-fade-up rounded-lg border border-worklyst-border bg-worklyst-surface p-3 shadow-xs"
		>
			<input
				ref={inputRef}
				type="text"
				value={title}
				onChange={(event) => {
					setTitle(event.target.value);
					setError(null);
				}}
				onKeyDown={(event) => {
					if (event.key === "Enter") {
						void handleSubmit();
					}
				}}
				placeholder="Título de la tarea..."
				aria-label="Título de la tarea"
				aria-invalid={!!error}
				disabled={isDisabled}
				className="w-full bg-transparent px-1 py-1 text-sm font-medium text-worklyst-text outline-none placeholder:font-normal placeholder:text-worklyst-text-sub"
			/>
			{error && (
				<p role="alert" className="mt-1 text-xs font-medium text-red-600">
					{error}
				</p>
			)}
			<div className="mt-2 flex items-center gap-2">
				<button
					type="button"
					data-testid="create-task-submit"
					onClick={() => void handleSubmit()}
					disabled={!title.trim() || isDisabled}
					className="rounded bg-primary-600 px-3 py-1 text-xs font-semibold text-white transition-colors hover:bg-primary-700 disabled:cursor-not-allowed disabled:opacity-50"
				>
					{isSubmitting ? "Creando..." : "Crear"}
				</button>
				<button
					type="button"
					data-testid="create-task-cancel"
					onClick={onCancel}
					disabled={isDisabled}
					className="rounded px-3 py-1 text-xs font-semibold text-worklyst-text-sub transition-colors hover:text-worklyst-text disabled:cursor-not-allowed disabled:opacity-50"
				>
					Cancelar
				</button>
			</div>
		</div>
	);
}
