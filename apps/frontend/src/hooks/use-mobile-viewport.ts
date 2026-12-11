import { useEffect, useState } from "react";

const MOBILE_QUERY = "(max-width: 767px)";

function matchesMobileQuery(): boolean {
	if (
		typeof window === "undefined" ||
		typeof window.matchMedia !== "function"
	) {
		return false;
	}
	return window.matchMedia(MOBILE_QUERY).matches;
}

/** `true` en viewports menores a md. Sin matchMedia (jsdom, SSR) devuelve false. */
export function useMobileViewport(): boolean {
	const [isMobile, setIsMobile] = useState(matchesMobileQuery);

	useEffect(() => {
		if (
			typeof window === "undefined" ||
			typeof window.matchMedia !== "function"
		) {
			return;
		}
		const mediaQuery = window.matchMedia(MOBILE_QUERY);
		const sync = () => setIsMobile(mediaQuery.matches);
		sync();
		mediaQuery.addEventListener("change", sync);
		return () => mediaQuery.removeEventListener("change", sync);
	}, []);

	return isMobile;
}
