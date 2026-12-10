// Modal genérico reutilizable con overlay, focus trap y animaciones optimizadas.
import { X } from "lucide-react";
import { type ReactNode, useEffect, useRef } from "react";

const FOCUSABLE_SELECTOR =
	'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

interface ModalProps {
	open: boolean;
	title: string;
	subtitle?: string;
	children: ReactNode;
	onClose: () => void;
	/** Ancho máximo del modal. Default: "lg" */
	size?: "sm" | "md" | "lg";
}

const SIZE_CLASSES = {
	sm: "max-w-sm",
	md: "max-w-md",
	lg: "max-w-lg",
} as const;

export function Modal({
	open,
	title,
	subtitle,
	children,
	onClose,
	size = "lg",
}: ModalProps) {
	const panelRef = useRef<HTMLDivElement>(null);
	const triggerRef = useRef<HTMLElement | null>(null);
	const onCloseRef = useRef(onClose);
	onCloseRef.current = onClose;

	// Focus trap: foco inicial, Escape para cerrar y ciclo de Tab dentro del panel.
	useEffect(() => {
		if (!open) return;

		triggerRef.current = document.activeElement as HTMLElement | null;
		panelRef.current?.querySelector<HTMLElement>(FOCUSABLE_SELECTOR)?.focus();

		const handleKeyDown = (event: KeyboardEvent) => {
			if (event.key === "Escape") {
				event.preventDefault();
				onCloseRef.current();
				return;
			}
			if (event.key !== "Tab") return;

			const panel = panelRef.current;
			if (!panel) return;
			const focusable = Array.from(
				panel.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR),
			);
			if (focusable.length === 0) {
				event.preventDefault();
				panel.focus();
				return;
			}

			const first = focusable[0];
			const last = focusable[focusable.length - 1];
			const active = document.activeElement;

			if (event.shiftKey) {
				if (active === first || active === panel) {
					event.preventDefault();
					last.focus();
				}
			} else if (active === last) {
				event.preventDefault();
				first.focus();
			}
		};

		document.addEventListener("keydown", handleKeyDown);
		return () => {
			document.removeEventListener("keydown", handleKeyDown);
			const trigger = triggerRef.current;
			if (trigger?.isConnected) {
				trigger.focus();
			}
			triggerRef.current = null;
		};
	}, [open]);

	if (!open) return null;

	return (
		<div className="fixed inset-0 z-50 flex items-center justify-center p-4">
			{/* Overlay con animación de entrada */}
			<button
				type="button"
				aria-label="Cerrar modal"
				tabIndex={-1}
				data-testid="modal-overlay"
				onClick={onClose}
				className="anim-fade absolute inset-0 cursor-default bg-slate-900/40 backdrop-blur-sm"
			/>

			{/* Panel del modal con animación de entrada */}
			<div
				ref={panelRef}
				role="dialog"
				aria-modal="true"
				aria-label={title}
				tabIndex={-1}
				className={`anim-modal relative flex max-h-[90vh] w-full ${SIZE_CLASSES[size]} flex-col overflow-y-auto rounded-xl border border-worklyst-border bg-worklyst-surface shadow-xl outline-none`}
			>
				{/* Header */}
				<header className="relative flex flex-col gap-1 px-6 pt-5 pb-2">
					<button
						type="button"
						onClick={onClose}
						aria-label="Cerrar"
						className="absolute top-4 right-4 flex h-8 w-8 items-center justify-center rounded-md text-worklyst-text-sub transition-colors hover:bg-worklyst-border hover:text-worklyst-text"
					>
						<X className="h-4 w-4" />
					</button>
					<h2 className="text-lg font-semibold text-worklyst-text">{title}</h2>
					{subtitle && (
						<p className="text-sm text-worklyst-text-sub">{subtitle}</p>
					)}
				</header>

				{/* Content */}
				<div className="flex flex-col gap-5 px-6 py-3">{children}</div>
			</div>
		</div>
	);
}
