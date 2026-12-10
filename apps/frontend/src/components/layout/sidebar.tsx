import { Link, useLocation, useNavigate } from "@tanstack/react-router";
import {
	Folder,
	LayoutDashboard,
	LogOut,
	MessageSquare,
	Settings,
	Users,
} from "lucide-react";
import { motion } from "motion/react";
import { type ComponentType, Fragment, type SVGProps, useState } from "react";
import { displayInitials, displayName } from "#/lib/auth/user-display";
import { matchProjectDetail } from "#/lib/navigation/path";
import { useActiveProjectStore } from "#/stores/active-project-store";
import { useAuthStore } from "#/stores/auth-store";

interface NavItem {
	id: string;
	href: string;
	label: string;
	icon: ComponentType<SVGProps<SVGSVGElement>>;
}

export const NAV_ITEMS: NavItem[] = [
	{ id: "dashboard", href: "/", label: "Dashboard", icon: LayoutDashboard },
	{ id: "projects", href: "/projects", label: "Mis Proyectos", icon: Folder },
	{ id: "groups", href: "/groups", label: "Grupos", icon: Users },
	{ id: "messages", href: "/messages", label: "Mensajes", icon: MessageSquare },
	{ id: "settings", href: "/settings", label: "Ajustes", icon: Settings },
];

export function Sidebar() {
	const location = useLocation();
	const navigate = useNavigate();
	const logout = useAuthStore((state) => state.logout);
	const user = useAuthStore((state) => state.user);
	const [isLoggingOut, setIsLoggingOut] = useState(false);

	// Indicador jerárquico: dentro de un detalle de proyecto el padre
	// "Mis Proyectos" queda en modo suave y la fila hija lleva el pill.
	const projectDetailId = matchProjectDetail(location.pathname);
	const activeProject = useActiveProjectStore((state) => state.activeProject);

	const name = displayName(user);
	const initials = displayInitials(name);

	const isActive = (href: string) => {
		if (href === "/") return location.pathname === "/";
		// El listado de proyectos solo está activo en la ruta exacta;
		// en el detalle el estado activo lo lleva la fila hija.
		if (href === "/projects") return location.pathname === "/projects";
		return location.pathname.startsWith(href);
	};

	const handleLogout = async () => {
		setIsLoggingOut(true);
		try {
			await logout();
			await navigate({ to: "/auth/signin" });
		} finally {
			setIsLoggingOut(false);
		}
	};

	return (
		<aside className="hidden md:flex flex-col h-dvh w-64 shrink-0 border-r border-worklyst-border bg-worklyst-surface select-none">
			<header className="flex items-center gap-3 px-5 py-5">
				<img
					className="w-8 h-8"
					src="/images/logo.svg"
					alt="Logo de Worklyst"
				/>
				<div className="flex flex-col">
					<h2 className="text-sm font-extrabold tracking-tight text-worklyst-text">
						Worklyst
					</h2>
					<span className="text-[10px] font-medium text-worklyst-text-sub uppercase tracking-widest">
						Gestor inteligente
					</span>
				</div>
			</header>

			<nav className="flex-1 flex flex-col gap-0.5 px-3 py-2">
				{NAV_ITEMS.map((item) => {
					const active = isActive(item.href);
					// Modo padre activo: "Mis Proyectos" mientras se visita un detalle.
					const parentActive =
						item.id === "projects" && projectDetailId !== null;
					return (
						<Fragment key={item.id}>
							<Link
								to={item.href}
								activeOptions={
									item.id === "projects" ? { exact: true } : undefined
								}
								aria-current={active ? "page" : undefined}
								data-testid={
									parentActive ? "sidebar-projects-parent" : undefined
								}
								data-parent-active={parentActive ? "true" : undefined}
								className={`
                group relative flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium
                transition-all duration-200 ease-out overflow-hidden
                ${
									parentActive
										? "bg-primary-50 text-primary-700 hover:bg-primary-100"
										: active
											? "text-white"
											: "text-worklyst-text-sub hover:bg-worklyst-tiza-bg hover:text-worklyst-text"
								}
              `}
							>
								{active && !parentActive && (
									<motion.span
										layoutId="nav-active"
										className="absolute inset-0 bg-primary-500 rounded-lg shadow-md shadow-primary-500/20"
										transition={{
											type: "spring",
											stiffness: 380,
											damping: 30,
										}}
									/>
								)}
								<span className="relative z-10 flex items-center justify-center size-4.5">
									<item.icon
										className={`size-4.5 transition-colors duration-200 ${
											parentActive
												? "text-primary-600"
												: active
													? "text-white"
													: "text-worklyst-text-sub group-hover:text-worklyst-text"
										}`}
									/>
								</span>
								<span className="relative z-10">{item.label}</span>
							</Link>
							{item.id === "projects" && projectDetailId !== null && (
								<Link
									to="/projects/$projectId"
									params={{ projectId: projectDetailId }}
									aria-current="page"
									title={activeProject?.nombre ?? "Proyecto actual"}
									data-testid="sidebar-project-child"
									className="group relative flex items-center gap-2 ml-6 mr-1 rounded-lg px-3 py-2 text-sm font-medium overflow-hidden text-white transition-colors"
								>
									{/* El pill compartido viaja del padre a la fila hija. */}
									<motion.span
										layoutId="nav-active"
										className="absolute inset-0 bg-primary-500 rounded-lg shadow-md shadow-primary-500/20"
										transition={{
											type: "spring",
											stiffness: 380,
											damping: 30,
										}}
									/>
									<span
										aria-hidden="true"
										className="relative z-10 size-1.5 shrink-0 rounded-full bg-white/90"
									/>
									{activeProject && activeProject.id === projectDetailId ? (
										<span className="relative z-10 truncate">
											{activeProject.nombre}
										</span>
									) : (
										<span
											aria-hidden="true"
											className="relative z-10 h-3 w-24 animate-pulse rounded-full bg-white/25"
										/>
									)}
								</Link>
							)}
						</Fragment>
					);
				})}
			</nav>

			<div className="px-3 pb-4">
				<div className="flex items-center gap-3 px-3 py-3 rounded-lg bg-worklyst-tiza-bg">
					<div className="shrink-0 flex items-center justify-center w-9 h-9 rounded-lg bg-primary-500 text-white text-xs font-bold tracking-wide">
						{initials}
					</div>
					<div className="flex-1 min-w-0">
						<p className="text-sm font-semibold text-worklyst-text truncate leading-tight">
							{name}
						</p>
						{user?.email ? (
							<p className="text-[11px] text-worklyst-text-sub truncate">
								{user.email}
							</p>
						) : null}
					</div>
					<button
						type="button"
						onClick={handleLogout}
						disabled={isLoggingOut}
						className="shrink-0 flex items-center justify-center w-8 h-8 rounded-md text-worklyst-text-sub hover:bg-red-50 hover:text-red-500 transition-all duration-200 cursor-pointer active:scale-95"
						title="Cerrar sesión"
					>
						<LogOut className="w-4 h-4" />
					</button>
				</div>
			</div>
		</aside>
	);
}
