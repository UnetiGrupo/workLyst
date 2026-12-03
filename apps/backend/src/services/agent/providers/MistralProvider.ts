import { OpenAICompatibleProvider } from './OpenRouterProvider';

// Proveedor de Mistral usando el SDK de openai con baseURL compatible.
export class MistralProvider extends OpenAICompatibleProvider {
  name = 'mistral';

  constructor() {
    const apiKey = process.env.MISTRAL_API_KEY;
    if (!apiKey) throw new Error('MISTRAL_API_KEY no configurada');

    super({
      baseURL: 'https://api.mistral.ai/v1',
      apiKey,
      model: process.env.AGENT_MODEL_MISTRAL || 'mistral-small-latest',
    });
  }
}
