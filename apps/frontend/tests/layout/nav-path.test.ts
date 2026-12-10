import { describe, expect, it } from "vitest";

import { matchProjectDetail } from "#/lib/navigation/path";

describe("matchProjectDetail", () => {
	it("returns the project id on a project detail path", () => {
		expect(matchProjectDetail("/projects/abc")).toBe("abc");
	});

	it("returns null on the exact projects list", () => {
		expect(matchProjectDetail("/projects")).toBeNull();
	});

	it("returns null on a trailing slash after the collection", () => {
		expect(matchProjectDetail("/projects/")).toBeNull();
	});

	it("returns null on the root path", () => {
		expect(matchProjectDetail("/")).toBeNull();
	});

	it("returns null on other collections", () => {
		expect(matchProjectDetail("/groups/xyz")).toBeNull();
	});

	it("tolerates project subroutes and keeps the id", () => {
		expect(matchProjectDetail("/projects/abc/tareas")).toBe("abc");
	});

	it("returns the raw segment without decoding", () => {
		expect(matchProjectDetail("/projects/a%20b")).toBe("a%20b");
	});
});
