import { describe, expect, it } from "vitest";
import { hasDataMutation } from "#/lib/agent/agent-data-events";

describe("hasDataMutation", () => {
  it("retorna true si incluye create_project", () => {
    expect(hasDataMutation(["create_project", "list_projects"])).toBe(true);
  });

  it("retorna true si incluye create_task", () => {
    expect(hasDataMutation(["create_task"])).toBe(true);
  });

  it("retorna true si incluye update_project", () => {
    expect(hasDataMutation(["update_project"])).toBe(true);
  });

  it("retorna true si incluye update_task", () => {
    expect(hasDataMutation(["update_task"])).toBe(true);
  });

  it("retorna true si incluye add_project_member", () => {
    expect(hasDataMutation(["add_project_member"])).toBe(true);
  });

  it("retorna false si solo hay consultas (list_projects, list_tasks)", () => {
    expect(hasDataMutation(["list_projects"])).toBe(false);
    expect(hasDataMutation(["list_tasks"])).toBe(false);
    expect(hasDataMutation(["list_projects", "list_tasks"])).toBe(false);
  });

  it("retorna false si el array está vacío", () => {
    expect(hasDataMutation([])).toBe(false);
  });

  it("retorna false para tools desconocidas", () => {
    expect(hasDataMutation(["unknown_tool", "another_tool"])).toBe(false);
  });

  it("detecta mutación incluso con tools de lectura mezcladas", () => {
    expect(
      hasDataMutation(["list_projects", "create_task", "list_tasks"])
    ).toBe(true);
  });
});
