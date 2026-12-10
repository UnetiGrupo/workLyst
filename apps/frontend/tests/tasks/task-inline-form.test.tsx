import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { TaskInlineForm } from "#/components/tasks/task-inline-form";

afterEach(() => {
	cleanup();
});

describe("TaskInlineForm", () => {
	it("focuses the title input automatically on mount", () => {
		render(
			<TaskInlineForm
				columnKey="pending"
				onSubmit={vi.fn()}
				onCancel={vi.fn()}
			/>,
		);

		const input = screen.getByLabelText("Título de la tarea");
		expect(document.activeElement).toBe(input);
	});

	it("keeps the create button disabled while the title is empty", async () => {
		const user = userEvent.setup();
		render(
			<TaskInlineForm
				columnKey="pending"
				onSubmit={vi.fn()}
				onCancel={vi.fn()}
			/>,
		);

		const submit = screen.getByTestId("create-task-submit") as HTMLButtonElement;
		expect(submit.disabled).toBe(true);

		// Solo espacios: sigue deshabilitado.
		await user.type(screen.getByLabelText("Título de la tarea"), "   ");
		expect(submit.disabled).toBe(true);
	});

	it("submits the trimmed title on click", async () => {
		const onSubmit = vi.fn().mockResolvedValue(undefined);
		const user = userEvent.setup();
		render(
			<TaskInlineForm
				columnKey="pending"
				onSubmit={onSubmit}
				onCancel={vi.fn()}
			/>,
		);

		await user.type(screen.getByLabelText("Título de la tarea"), "  Tarea A  ");
		const submit = screen.getByTestId("create-task-submit") as HTMLButtonElement;
		expect(submit.disabled).toBe(false);

		await user.click(submit);

		expect(onSubmit).toHaveBeenCalledTimes(1);
		expect(onSubmit).toHaveBeenCalledWith("Tarea A");
	});

	it("submits on Enter and disables the controls while submitting", async () => {
		let resolveSubmission!: () => void;
		const onSubmit = vi.fn().mockImplementation(
			() =>
				new Promise<void>((resolve) => {
					resolveSubmission = resolve;
				}),
		);
		const user = userEvent.setup();
		render(
			<TaskInlineForm
				columnKey="pending"
				onSubmit={onSubmit}
				onCancel={vi.fn()}
			/>,
		);

		const input = screen.getByLabelText("Título de la tarea") as HTMLInputElement;
		await user.type(input, "Con Enter{Enter}");

		expect(onSubmit).toHaveBeenCalledWith("Con Enter");

		// En vuelo: input y botón deshabilitados.
		expect(input.disabled).toBe(true);
		expect(
			(screen.getByTestId("create-task-submit") as HTMLButtonElement).disabled,
		).toBe(true);

		resolveSubmission();
		await waitFor(() =>
			expect(
				(screen.getByTestId("create-task-submit") as HTMLButtonElement).disabled,
			).toBe(false),
		);
	});

	it("re-enables the form after a failed submission", async () => {
		const onSubmit = vi.fn().mockRejectedValue(new Error("boom"));
		const user = userEvent.setup();
		render(
			<TaskInlineForm
				columnKey="pending"
				onSubmit={onSubmit}
				onCancel={vi.fn()}
			/>,
		);

		await user.type(screen.getByLabelText("Título de la tarea"), "Fallida");
		await user.click(screen.getByTestId("create-task-submit"));

		expect(
			(screen.getByTestId("create-task-submit") as HTMLButtonElement).disabled,
		).toBe(false);
	});

	it("cancels through the cancel button", async () => {
		const onCancel = vi.fn();
		const user = userEvent.setup();
		render(
			<TaskInlineForm
				columnKey="in_progress"
				onSubmit={vi.fn()}
				onCancel={onCancel}
			/>,
		);

		await user.click(screen.getByTestId("create-task-cancel"));
		expect(onCancel).toHaveBeenCalledTimes(1);
	});

	it("cancels on Escape", async () => {
		const onCancel = vi.fn();
		const user = userEvent.setup();
		render(
			<TaskInlineForm
				columnKey="pending"
				onSubmit={vi.fn()}
				onCancel={onCancel}
			/>,
		);

		await user.keyboard("{Escape}");
		expect(onCancel).toHaveBeenCalledTimes(1);
	});

	it("cancels on a click outside the form", async () => {
		const onCancel = vi.fn();
		const user = userEvent.setup();
		render(
			<div>
				<div data-testid="outside">Fuera</div>
				<TaskInlineForm
					columnKey="pending"
					onSubmit={vi.fn()}
					onCancel={onCancel}
				/>
			</div>,
		);

		await user.click(screen.getByTestId("outside"));
		expect(onCancel).toHaveBeenCalledTimes(1);
	});

	it("does not cancel on a click inside the form", async () => {
		const onCancel = vi.fn();
		const user = userEvent.setup();
		render(
			<TaskInlineForm
				columnKey="pending"
				onSubmit={vi.fn()}
				onCancel={onCancel}
			/>,
		);

		await user.click(screen.getByTestId("task-inline-form"));
		expect(onCancel).not.toHaveBeenCalled();
	});
});
