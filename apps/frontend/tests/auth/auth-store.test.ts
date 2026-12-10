import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { api } from "#/lib/api";
import { authApi, authService } from "#/lib/auth/auth-api";
import { AuthError, type Session } from "#/lib/auth/types";
import { SESSION_TOKEN_KEY, useAuthStore } from "#/stores/auth-store";

// Store de sesión: el servicio se doble con `vi.spyOn` (sin red ni mocks).

const RATE_LIMIT_MESSAGE =
	"Demasiados intentos de inicio de sesión, por favor intente nuevamente después de 15 minutos";

const CREDENTIALS = {
	email: "demo@worklyst.com",
	password: "Password1!",
};

const REGISTER_DATA = {
	fullName: "Ada Lovelace",
	email: "ada@worklyst.com",
	password: "Password1!",
};

function fakeSession(overrides: Partial<Session> = {}): Session {
	return {
		token: "session-token",
		user: { id: "9", nombre: "Ada Lovelace", email: CREDENTIALS.email },
		...overrides,
	};
}

function toBase64Url(value: string): string {
	const base64 = globalThis.btoa(
		String.fromCharCode(...new TextEncoder().encode(value)),
	);
	return base64.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function buildToken(payload: Record<string, unknown>): string {
	const header = toBase64Url(JSON.stringify({ alg: "HS256", typ: "JWT" }));
	const body = toBase64Url(JSON.stringify(payload));
	return `${header}.${body}.sig`;
}

function nowInSeconds(): number {
	return Math.floor(Date.now() / 1000);
}

beforeEach(() => {
	localStorage.clear();
	useAuthStore.setState({ token: null, user: null, status: "guest" });
});

afterEach(() => {
	vi.restoreAllMocks();
});

describe("useAuthStore.login", () => {
	it("stores the session and persists the token for valid credentials", async () => {
		const login = vi
			.spyOn(authService, "login")
			.mockResolvedValue(fakeSession());

		await useAuthStore.getState().login({ ...CREDENTIALS });

		const state = useAuthStore.getState();
		expect(login).toHaveBeenCalledWith(CREDENTIALS);
		expect(state.status).toBe("authenticated");
		expect(state.user?.email).toBe(CREDENTIALS.email);
		expect(state.token).toBe("session-token");
		expect(localStorage.getItem(SESSION_TOKEN_KEY)).toBe(state.token);
	});

	it("trims the email before sending it", async () => {
		const login = vi
			.spyOn(authService, "login")
			.mockResolvedValue(fakeSession());

		await useAuthStore.getState().login({
			email: `  ${CREDENTIALS.email}  `,
			password: CREDENTIALS.password,
		});

		expect(login).toHaveBeenCalledWith(CREDENTIALS);
	});

	it("surfaces invalid_credentials and returns to guest", async () => {
		vi.spyOn(authService, "login").mockRejectedValue(
			new AuthError("invalid_credentials", "Credenciales inválidas", 401),
		);

		await expect(
			useAuthStore.getState().login({ ...CREDENTIALS }),
		).rejects.toMatchObject({
			code: "invalid_credentials",
			status: 401,
		});

		expect(useAuthStore.getState().status).toBe("guest");
		expect(localStorage.getItem(SESSION_TOKEN_KEY)).toBeNull();
	});

	it("surfaces missing_fields without persisting a session", async () => {
		vi.spyOn(authService, "login").mockRejectedValue(
			new AuthError("missing_fields", "Todos los campos son obligatorios", 400),
		);

		await expect(
			useAuthStore.getState().login({ email: "", password: "" }),
		).rejects.toMatchObject({
			code: "missing_fields",
			status: 400,
		});

		expect(useAuthStore.getState().status).toBe("guest");
		expect(localStorage.getItem(SESSION_TOKEN_KEY)).toBeNull();
	});

	it("surfaces rate_limited with the backend message", async () => {
		// El límite de intentos lo aplica el backend (429): se simula su error.
		vi.spyOn(authService, "login").mockRejectedValue(
			new AuthError("rate_limited", RATE_LIMIT_MESSAGE, 429),
		);

		await expect(
			useAuthStore.getState().login({ ...CREDENTIALS }),
		).rejects.toMatchObject({
			code: "rate_limited",
			status: 429,
			message: RATE_LIMIT_MESSAGE,
		});

		expect(useAuthStore.getState().status).toBe("guest");
		expect(localStorage.getItem(SESSION_TOKEN_KEY)).toBeNull();
	});
});

describe("useAuthStore.register", () => {
	it("registers, chains login and authenticates", async () => {
		vi.spyOn(authService, "register").mockResolvedValue({
			id: "9",
			nombre: "Ada Lovelace",
			email: REGISTER_DATA.email,
		});
		vi.spyOn(authService, "login").mockResolvedValue(
			fakeSession({
				user: {
					id: "9",
					nombre: "Ada Lovelace",
					email: REGISTER_DATA.email,
				},
			}),
		);

		await useAuthStore.getState().register({ ...REGISTER_DATA });

		const state = useAuthStore.getState();
		expect(state.status).toBe("authenticated");
		expect(state.user?.nombre).toBe("Ada Lovelace");
		expect(state.user?.email).toBe("ada@worklyst.com");
		expect(localStorage.getItem(SESSION_TOKEN_KEY)).toBe(state.token);
	});

	it("sends the registration payload under the `usuario` key", async () => {
		const post = vi
			.spyOn(api, "post")
			.mockResolvedValueOnce({
				data: {
					usuario: { id: "9", nombre: "Ada", email: "ada@worklyst.com" },
				},
			})
			.mockResolvedValueOnce({
				data: {
					sessionToken: "header.payload.sig",
					usuario: { id: "9", nombre: "Ada", email: "ada@worklyst.com" },
				},
			});
		// Delegar en el adaptador real para ejercitar el mapeo del payload.
		// `authService` y `authApi` son hoy el mismo objeto: se capturan las
		// implementaciones originales antes de espiarlas para no recursar.
		const realRegister = authApi.register.bind(authApi);
		const realLogin = authApi.login.bind(authApi);
		vi.spyOn(authService, "register").mockImplementation((data) =>
			realRegister(data),
		);
		vi.spyOn(authService, "login").mockImplementation((credentials) =>
			realLogin(credentials),
		);

		await useAuthStore.getState().register({ ...REGISTER_DATA });

		expect(post).toHaveBeenNthCalledWith(1, "/api/auth/register", {
			usuario: "Ada Lovelace",
			email: "ada@worklyst.com",
			password: "Password1!",
		});
		expect(useAuthStore.getState().status).toBe("authenticated");
	});

	it("surfaces duplicate_email and keeps the user as guest", async () => {
		vi.spyOn(authService, "register").mockRejectedValue(
			new AuthError("duplicate_email", "El usuario ya existe", 400),
		);

		await expect(
			useAuthStore.getState().register({
				fullName: "Demo Dos",
				email: CREDENTIALS.email,
				password: "Password1!",
			}),
		).rejects.toMatchObject({
			code: "duplicate_email",
			status: 400,
			message: "El usuario ya existe",
		});

		expect(useAuthStore.getState().status).toBe("guest");
		expect(localStorage.getItem(SESSION_TOKEN_KEY)).toBeNull();
	});

	it("surfaces missing_fields separately from duplicate_email", async () => {
		vi.spyOn(authService, "register").mockRejectedValue(
			new AuthError("missing_fields", "Todos los campos son obligatorios", 400),
		);

		await expect(
			useAuthStore.getState().register({
				fullName: "   ",
				email: "nadie@worklyst.com",
				password: "",
			}),
		).rejects.toMatchObject({
			code: "missing_fields",
			status: 400,
			message: "Todos los campos son obligatorios",
		});

		expect(useAuthStore.getState().status).toBe("guest");
	});
});

describe("useAuthStore.logout", () => {
	it("clears the session and storage on success", async () => {
		vi.spyOn(authService, "logout").mockResolvedValue(undefined);
		useAuthStore.setState({
			token: "token-1",
			user: { id: "1", email: CREDENTIALS.email },
			status: "authenticated",
		});
		localStorage.setItem(SESSION_TOKEN_KEY, "token-1");

		await useAuthStore.getState().logout();

		const state = useAuthStore.getState();
		expect(state.status).toBe("guest");
		expect(state.token).toBeNull();
		expect(state.user).toBeNull();
		expect(localStorage.getItem(SESSION_TOKEN_KEY)).toBeNull();
	});

	it("clears the session even when the API rejects", async () => {
		vi.spyOn(authService, "logout").mockRejectedValue(new Error("network"));
		useAuthStore.setState({
			token: "token-1",
			user: { id: "1", email: CREDENTIALS.email },
			status: "authenticated",
		});
		localStorage.setItem(SESSION_TOKEN_KEY, "token-1");

		await expect(useAuthStore.getState().logout()).resolves.toBeUndefined();

		const state = useAuthStore.getState();
		expect(state.status).toBe("guest");
		expect(state.token).toBeNull();
		expect(localStorage.getItem(SESSION_TOKEN_KEY)).toBeNull();
	});
});

describe("useAuthStore.restoreSession", () => {
	it("restores id and email from a valid stored token", async () => {
		const token = buildToken({
			id: "42",
			email: "ada@worklyst.com",
			exp: nowInSeconds() + 3600,
		});
		localStorage.setItem(SESSION_TOKEN_KEY, token);

		await useAuthStore.getState().restoreSession();

		const state = useAuthStore.getState();
		expect(state.status).toBe("authenticated");
		expect(state.token).toBe(token);
		expect(state.user).toEqual({ id: "42", email: "ada@worklyst.com" });
	});

	it("clears an expired token and stays guest", async () => {
		const token = buildToken({
			id: "42",
			email: "ada@worklyst.com",
			exp: nowInSeconds() - 10,
		});
		localStorage.setItem(SESSION_TOKEN_KEY, token);

		await useAuthStore.getState().restoreSession();

		expect(useAuthStore.getState().status).toBe("guest");
		expect(localStorage.getItem(SESSION_TOKEN_KEY)).toBeNull();
	});

	it("clears a corrupt token and stays guest", async () => {
		localStorage.setItem(SESSION_TOKEN_KEY, "not-a-token");

		await useAuthStore.getState().restoreSession();

		expect(useAuthStore.getState().status).toBe("guest");
		expect(localStorage.getItem(SESSION_TOKEN_KEY)).toBeNull();
	});

	it("passes through loading while deciding the session", async () => {
		const statuses: string[] = [];
		const unsubscribe = useAuthStore.subscribe((state) =>
			statuses.push(state.status),
		);

		await useAuthStore.getState().restoreSession();
		unsubscribe();

		expect(statuses).toContain("loading");
		expect(statuses.at(-1)).toBe("guest");
	});

	it("stays guest when there is no stored token", async () => {
		await useAuthStore.getState().restoreSession();

		expect(useAuthStore.getState().status).toBe("guest");
	});
});
