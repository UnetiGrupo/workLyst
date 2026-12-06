import { OpenAICompatibleProvider } from './OpenAICompatibleProvider';

// Proveedor de Groq usando su API compatible con OpenAI (fallback de baja latencia).
export class GroqProvider extends OpenAICompatibleProvider {
  name = 'groq';

  constructor() {
    const apiKey = process.env.GROQ_API_KEY;
    if (!apiKey) throw new Error('GROQ_API_KEY no configurada');

    super({
      baseURL: 'https://api.groq.com/openai/v1',
      apiKey,
      model: process.env.AGENT_MODEL_GROQ || 'llama-3.3-70b-versatile',
    });
  }
}
