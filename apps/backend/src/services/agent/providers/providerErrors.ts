// Clasificación de errores de proveedores LLM: rate limit (429), errores de servidor (5xx)
// y cabecera Retry-After. Se usa duck-typing para funcionar con cualquier SDK
// (openai APIError, @google/genai ApiError, errores de fetch, etc.).

interface ErrorWithMeta extends Error {
  status?: unknown;
  code?: unknown;
  headers?: unknown;
}

export interface ProviderErrorInfo {
  rateLimited: boolean;
  serverError: boolean;
  retryAfterMs?: number;
}

// Extrae un header de un objeto de headers (objeto plano o Headers de fetch).
function readHeader(headers: unknown, name: string): string | undefined {
  if (!headers || typeof headers !== 'object') return undefined;
  const lower = name.toLowerCase();

  if (typeof (headers as { get?: unknown }).get === 'function') {
    const value = (headers as Headers).get(name) ?? (headers as Headers).get(lower);
    return value ?? undefined;
  }

  for (const [key, value] of Object.entries(headers as Record<string, unknown>)) {
    if (key.toLowerCase() === lower && typeof value === 'string') {
      return value;
    }
  }
  return undefined;
}

// Retry-After puede venir en segundos ("30") o como fecha HTTP.
function parseRetryAfter(raw: string): number | undefined {
  const seconds = Number(raw);
  if (Number.isFinite(seconds) && seconds >= 0) {
    return Math.round(seconds * 1000);
  }
  const date = Date.parse(raw);
  if (!Number.isNaN(date)) {
    const delta = date - Date.now();
    return delta > 0 ? delta : 0;
  }
  return undefined;
}

export function classifyProviderError(error: unknown): ProviderErrorInfo {
  const meta = error as ErrorWithMeta;

  // El SDK de openai expone status; @google/genai expone code.
  const status =
    typeof meta?.status === 'number'
      ? meta.status
      : typeof meta?.code === 'number'
        ? meta.code
        : undefined;

  // Fallback: algunos errores solo llevan el código en el mensaje.
  const message = error instanceof Error ? error.message : String(error);
  const messageStatus = /\b(429|5\d\d)\b/.exec(message)?.[0];

  const rateLimited = status === 429 || messageStatus === '429' || /rate.?limit|resource.?exhausted|too many requests/i.test(message);
  const serverError = (typeof status === 'number' && status >= 500 && status < 600) || /internal server error|bad gateway|service unavailable/i.test(message);

  const retryAfterRaw = readHeader(meta?.headers, 'Retry-After');
  const retryAfterMs = retryAfterRaw ? parseRetryAfter(retryAfterRaw) : undefined;

  return { rateLimited, serverError, ...(retryAfterMs !== undefined && { retryAfterMs }) };
}

// Crea un error 429 con metadatos (usado por MockProvider y reutilizable en tests).
export function createRateLimitError(message = '429 Too Many Requests', retryAfterSeconds?: number): Error {
  const error: ErrorWithMeta = new Error(message);
  error.status = 429;
  error.headers = retryAfterSeconds !== undefined ? { 'Retry-After': String(retryAfterSeconds) } : {};
  return error;
}

// Indica si el error proviene de un aborto del signal (timeout o cancelación del usuario).
export function isAbortError(error: unknown): boolean {
  return (
    error instanceof Error &&
    (error.name === 'AbortError' || error.name === 'TimeoutError' || /abort(ed)?|timed? ?out/i.test(error.message))
  );
}
