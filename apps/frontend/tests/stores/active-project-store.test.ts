import { beforeEach, describe, expect, it } from "vitest";

import { useActiveProjectStore } from "#/stores/active-project-store";

describe("active-project-store", () => {
	beforeEach(() => {
		useActiveProjectStore.setState({ activeProject: null });
	});

	it("starts without an active project", () => {
		expect(useActiveProjectStore.getState().activeProject).toBeNull();
	});

	it("stores the active project", () => {
		useActiveProjectStore
			.getState()
			.setActiveProject({ id: "abc", nombre: "App Worklyst" });

		expect(useActiveProjectStore.getState().activeProject).toEqual({
			id: "abc",
			nombre: "App Worklyst",
		});
	});

	it("clears the active project with null", () => {
		const { setActiveProject } = useActiveProjectStore.getState();
		setActiveProject({ id: "abc", nombre: "App Worklyst" });
		setActiveProject(null);

		expect(useActiveProjectStore.getState().activeProject).toBeNull();
	});
});
