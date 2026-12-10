import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { Select } from "#/components/common/select";

// Select personalizado: apertura, selección, teclado y estados visibles.

const OPTIONS = [
	{ value: "g1", label: "Grupo Alfa" },
	{ value: "g2", label: "Grupo Beta" },
	{ value: "g3", label: "Grupo Gamma" },
];

function renderSelect(
	props: Partial<Parameters<typeof Select>[0]> = {},
): { onChange: ReturnType<typeof vi.fn> } {
	const onChange = vi.fn();
	render(
		<Select
			label="Grupo"
			value={null}
			options={OPTIONS}
			onChange={onChange}
			placeholder="Selecciona un grupo"
			{...props}
		/>,
	);
	return { onChange };
}

afterEach(cleanup);

describe("Select", () => {
	it("shows the label and the placeholder when no value is selected", () => {
		renderSelect();

		expect(screen.getByLabelText("Grupo")).toBeTruthy();
		expect(screen.getByText("Selecciona un grupo")).toBeTruthy();
		expect(screen.queryByRole("listbox")).toBeNull();
	});

	it("shows the selected option as the trigger text", () => {
		renderSelect({ value: "g2" });

		const trigger = screen.getByRole("combobox");
		expect(trigger.textContent).toContain("Grupo Beta");
	});

	it("opens the listbox on click and commits the chosen option", async () => {
		const user = userEvent.setup();
		const { onChange } = renderSelect();

		await user.click(screen.getByRole("combobox"));
		expect(screen.getByRole("listbox")).toBeTruthy();
		expect(
			screen.getByRole("option", { name: "Grupo Beta" }),
		).toBeTruthy();

		await user.click(screen.getByRole("option", { name: "Grupo Beta" }));

		expect(onChange).toHaveBeenCalledWith("g2");
		expect(screen.queryByRole("listbox")).toBeNull();
	});

	it("marks the selected option with aria-selected", async () => {
		const user = userEvent.setup();
		renderSelect({ value: "g1" });

		await user.click(screen.getByRole("combobox"));

		expect(
			screen.getByRole("option", { name: "Grupo Alfa", selected: true }),
		).toBeTruthy();
		expect(
			screen.getByRole("option", { name: "Grupo Beta", selected: false }),
		).toBeTruthy();
	});

	it("opens with ArrowDown, moves with arrows and commits with Enter", async () => {
		const user = userEvent.setup();
		const { onChange } = renderSelect();

		const trigger = screen.getByRole("combobox");
		trigger.focus();

		await user.keyboard("{ArrowDown}");
		expect(screen.getByRole("listbox")).toBeTruthy();

		// El foco virtual arranca en la primera opción (sin valor previo).
		await user.keyboard("{ArrowDown}");
		await user.keyboard("{Enter}");

		expect(onChange).toHaveBeenCalledWith("g2");
		expect(screen.queryByRole("listbox")).toBeNull();
		expect(document.activeElement).toBe(trigger);
	});

	it("closes with Escape without committing and keeps the focus", async () => {
		const user = userEvent.setup();
		const { onChange } = renderSelect();

		const trigger = screen.getByRole("combobox");
		trigger.focus();
		await user.keyboard("{ArrowDown}");
		await user.keyboard("{Escape}");

		expect(screen.queryByRole("listbox")).toBeNull();
		expect(onChange).not.toHaveBeenCalled();
		expect(document.activeElement).toBe(trigger);
	});

	it("shows the empty message when there are no options", async () => {
		const user = userEvent.setup();
		renderSelect({ options: [] });

		await user.click(screen.getByRole("combobox"));

		expect(screen.getByText("No hay opciones disponibles")).toBeTruthy();
	});

	it("shows the error message under the control", () => {
		renderSelect({ error: "Campo obligatorio" });

		expect(screen.getByText("Campo obligatorio")).toBeTruthy();
	});

	it("does not open the listbox when disabled", async () => {
		const user = userEvent.setup();
		renderSelect({ disabled: true });

		await user.click(screen.getByRole("combobox"));

		expect(screen.queryByRole("listbox")).toBeNull();
	});
});
