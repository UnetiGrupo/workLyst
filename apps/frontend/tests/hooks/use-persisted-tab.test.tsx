import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { usePersistedTab } from "#/hooks/use-persisted-tab";

const MODES = ["grid", "list"] as const;
const KEY = "worklyst.test.tab";

beforeEach(() => {
	globalThis.localStorage.clear();
});

afterEach(() => {
	vi.restoreAllMocks();
});

describe("usePersistedTab", () => {
	it("returns the default value when localStorage is empty", () => {
		const { result } = renderHook(() => usePersistedTab(KEY, "grid", MODES));
		expect(result.current[0]).toBe("grid");
	});

	it("hydrates from localStorage when a valid value is stored", () => {
		globalThis.localStorage.setItem(KEY, "list");
		const { result } = renderHook(() => usePersistedTab(KEY, "grid", MODES));
		expect(result.current[0]).toBe("list");
	});

	it("falls back to default when localStorage has an invalid value", () => {
		globalThis.localStorage.setItem(KEY, "invalid-value");
		const { result } = renderHook(() => usePersistedTab(KEY, "grid", MODES));
		expect(result.current[0]).toBe("grid");
	});

	it("persists updates to localStorage and ignores invalid values", () => {
		const { result } = renderHook(() => usePersistedTab(KEY, "grid", MODES));

		act(() => {
			result.current[1]("list");
		});
		expect(result.current[0]).toBe("list");
		expect(globalThis.localStorage.getItem(KEY)).toBe("list");

		act(() => {
			result.current[1]("unknown" as (typeof MODES)[number]);
		});
		expect(result.current[0]).toBe("list");
		expect(globalThis.localStorage.getItem(KEY)).toBe("list");
	});

	it("degrades gracefully when localStorage throws", () => {
		vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
			throw new Error("blocked");
		});
		vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
			throw new Error("blocked");
		});

		const { result } = renderHook(() => usePersistedTab(KEY, "grid", MODES));
		expect(result.current[0]).toBe("grid");

		act(() => {
			result.current[1]("list");
		});
		expect(result.current[0]).toBe("list");
	});
});
