import { OpenAICompatibleProvider } from './OpenAICompatibleProvider';

// Re-export de compatibilidad: código existente que importaba la base desde aquí sigue funcionando.
export { OpenAICompatibleProvider } from './OpenAICompatibleProvider';

// Proveedor de OpenRouter usando el SDK de openai con baseURL custom.
export class OpenRouterProvider extends OpenAICompatibleProvider {
  name = 'openrouter';

  constructor() {
    const apiKey = process.env.OPENROUTER_API_KEY;
    if (!apiKey) throw new Error('OPENROUTER_API_KEY no configurada');

    super({
      baseURL: 'https://openrouter.ai/api/v1',
      apiKey,
      model: process.env.AGENT_MODEL_OPENROUTER || 'meta-llama/llama-3.3-70b-instruct:free',
    });
  }
}
