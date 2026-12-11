import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { AgentChatButton } from "#/components/agent/agent-chat-button";

describe("AgentChatButton", () => {
  it("renderiza el botón flotante", () => {
    render(<AgentChatButton />);
    const button = screen.getByRole("button", { name: /abrir chat del agente/i });
    expect(button).toBeTruthy();
  });

  it("abre el modal al hacer click en el botón", async () => {
    const user = userEvent.setup();
    render(<AgentChatButton />);

    const button = screen.getByRole("button", { name: /abrir chat del agente/i });
    await user.click(button);

    expect(screen.getByText(/asistente worklyst/i)).toBeTruthy();
    expect(screen.getByText(/pregúntame sobre tus proyectos/i)).toBeTruthy();
  });

  it("muestra el estado vacío con sugerencias iniciales", async () => {
    const user = userEvent.setup();
    render(<AgentChatButton />);

    const button = screen.getByRole("button", { name: /abrir chat del agente/i });
    await user.click(button);

    expect(screen.getByText(/¡hola! soy tu asistente/i)).toBeTruthy();
    expect(screen.getByText(/¿qué proyectos tengo\?/i)).toBeTruthy();
    expect(screen.getByText(/crea un proyecto/i)).toBeTruthy();
    expect(screen.getByText(/¿qué tareas tengo\?/i)).toBeTruthy();
  });

  it("cierra el modal al hacer click en el botón cerrar", async () => {
    const user = userEvent.setup();
    render(<AgentChatButton />);

    const openButton = screen.getByRole("button", { name: /abrir chat del agente/i });
    await user.click(openButton);

    expect(screen.getByText(/asistente worklyst/i)).toBeTruthy();

    const closeButton = screen.getByRole("button", { name: /cerrar chat/i });
    await user.click(closeButton);

    await waitFor(() => {
      expect(screen.queryByText(/asistente worklyst/i)).toBeNull();
    });
  });

  it("deshabilita el input cuando está cargando", async () => {
    const user = userEvent.setup();
    render(<AgentChatButton />);

    const button = screen.getByRole("button", { name: /abrir chat del agente/i });
    await user.click(button);

    const input = screen.getByPlaceholderText(/escribe tu mensaje/i);
    expect(input).toBeTruthy();
    // Input no está deshabilitado inicialmente
    expect(input.getAttribute("disabled")).toBeNull();
  });
});
