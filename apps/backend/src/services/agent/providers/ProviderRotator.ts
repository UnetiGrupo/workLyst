import { LLMProvider, LLMResponse, Message, ToolDefinition } from './types';
import { GoogleProvider } from './GoogleProvider';
import { OpenRouterProvider } from './OpenRouterProvider';
import { MistralProvider } from './MistralProvider';

// Rotación round-robin entre proveedores LLM con fallback reactivo ante errores.
export class ProviderRotator {
  private providers: LLMProvider[] = [];
  private nextIndex = 0;

  constructor() {
    // Solo se registran proveedores con API key configurada
    if (process.env.GEMINI_API_KEY) {
      try {
        this.providers.push(new GoogleProvider());
      } catch (e) {
        console.warn('[ProviderRotator] GoogleProvider no disponible:', (e as Error).message);
      }
    }
    if (process.env.OPENROUTER_API_KEY) {
      try {
        this.providers.push(new OpenRouterProvider());
      } catch (e) {
        console.warn('[ProviderRotator] OpenRouterProvider no disponible:', (e as Error).message);
      }
    }
    if (process.env.MISTRAL_API_KEY) {
      try {
        this.providers.push(new MistralProvider());
      } catch (e) {
        console.warn('[ProviderRotator] MistralProvider no disponible:', (e as Error).message);
      }
    }

    if (this.providers.length === 0) {
      console.error('[ProviderRotator] No hay proveedores de IA configurados. Verifica las variables de entorno.');
    }
  }

  // Indica si hay al menos un proveedor disponible
  hasProviders(): boolean {
    return this.providers.length > 0;
  }

  // Devuelve el siguiente proveedor en la rotación round-robin
  async getNext(): Promise<LLMProvider> {
    if (!this.hasProviders()) {
      throw new Error('No hay proveedores de IA disponibles en este momento');
    }
    const provider = this.providers[this.nextIndex % this.providers.length];
    this.nextIndex = (this.nextIndex + 1) % this.providers.length;
    return provider;
  }

  // Marca un proveedor como fallido: avanza la rotación para evitarlo en la siguiente llamada.
  recordFailure(providerName: string): void {
    const index = this.providers.findIndex((p) => p.name === providerName);
    if (index !== -1) {
      this.nextIndex = (index + 1) % this.providers.length;
    }
  }

  // Ejecuta un chat probando primero el proveedor preferido (si se indica) y luego el resto en round-robin.
  // Devuelve el proveedor usado para poder reutilizarlo en iteraciones siguientes de la misma petición.
  async chat(
    messages: Message[],
    tools?: ToolDefinition[],
    preferred?: LLMProvider
  ): Promise<{ response: LLMResponse; provider: LLMProvider }> {
    if (!this.hasProviders()) {
      throw new Error('No hay proveedores de IA disponibles en este momento');
    }

    // Orden de intentos: preferido primero, luego el resto desde el índice de rotación
    const ordered: LLMProvider[] = [];
    if (preferred && this.providers.includes(preferred)) {
      ordered.push(preferred);
    }
    for (let i = 0; i < this.providers.length; i++) {
      const provider = this.providers[(this.nextIndex + i) % this.providers.length];
      if (!ordered.includes(provider)) {
        ordered.push(provider);
      }
    }

    let lastError: unknown;
    for (const provider of ordered) {
      try {
        const response = await provider.chat(messages, tools);
        if (response.finishReason === 'error') {
          throw new Error(`El proveedor ${provider.name} no devolvió respuesta`);
        }
        // El round-robin avanza al proveedor siguiente tras una llamada exitosa
        this.nextIndex = (this.providers.indexOf(provider) + 1) % this.providers.length;
        return { response, provider };
      } catch (error) {
        console.error(`[ProviderRotator] Fallo en ${provider.name}:`, error);
        lastError = error;
      }
    }

    throw lastError instanceof Error
      ? lastError
      : new Error('Todos los proveedores de IA fallaron');
  }
}
