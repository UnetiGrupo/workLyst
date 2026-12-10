// Modo básico (HU-05, spec 002): respuesta degradada SIN LLM.
//
// Se activa cuando:
// - La cuota diaria (usuario o global) está agotada y el fast-path no aplica.
// - Todos los proveedores de IA fallan (AllProvidersFailedError).
//
// Comportamiento:
// - Intenciones de LECTURA (proyectos/tareas): responde con datos reales de la
//   BD reutilizando el fast-path determinista (ToolExecutor + plantilla).
// - Intenciones de ESCRITURA (crear, actualizar, asignar, mejorar...): NO
//   ejecuta nada; responde con un mensaje claro para reintentar en unos minutos.
// - Cualquier otro mensaje: mensaje de indisponibilidad genérico.
//
// El modo básico nunca consume cuota ni llama al LLM.

import { tryFastPath, FastPathDeps } from './fastPath';

// Mensaje para intenciones de escritura en modo básico (no se ejecutan).
export const BASIC_WRITE_BLOCKED =
  'La IA no está disponible. No puedo crear o modificar datos ahora. Reintenta en unos minutos.';

// Mensaje para mensajes que no son una consulta conocida.
export const BASIC_UNAVAILABLE =
  'La IA no está disponible en este momento. Puedes consultar tus proyectos y tareas con los comandos habituales, o reintentar en unos minutos.';

// Verbos de acción (misma lista que el fast-path): si el mensaje contiene
// alguno, la intención es de escritura y el modo básico NO ejecuta nada.
// Incluye el patrón "mejora ... descripción" (HU-04): en modo básico NO hay
// LLM, así que la mejora de descripciones se bloquea con el mensaje de
// escritura (el paso posterior determinista de AgentService tampoco aplica
// porque depende del DescriptionImprover, que llama al LLM).
const ACTION_VERBS =
  /\b(crea\w*|mejora\w*|asigna\w*|actualiza\w*|agrega\w*|anade\w*|anademe\w*|elimina\w*|borra\w*|modifica\w*|renombra\w*|edita\w*|completa\w*|termina\w*|marca\w*|cancela\w*|mueve\w*|mover\w*|reordena\w*|cierra\w*|cerrar\w*|archiva\w*)\b/;

// Normaliza el mensaje igual que el fast-path: minúsculas, sin acentos, sin
// puntuación, espacios colapsados.
function normalize(message: string): string {
  return message
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[¿?¡!.,;:()"'`—–]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

// Genera la respuesta del modo básico para un mensaje del usuario, SIN LLM.
// - Si detecta verbo de acción: mensaje de escritura bloqueada.
// - Si es una consulta de lectura conocida (proyectos/tareas): datos reales
//   de la BD vía tryFastPath (ToolExecutor + plantilla).
// - En cualquier otro caso: mensaje de indisponibilidad genérico.
export async function generateBasicReply(
  userId: string,
  message: string,
  deps?: FastPathDeps
): Promise<string> {
  const normalized = normalize(message);

  // Regla dura: con verbo de acción NADA se ejecuta en modo básico.
  if (normalized && ACTION_VERBS.test(normalized)) {
    return BASIC_WRITE_BLOCKED;
  }

  try {
    // Consultas de lectura conocidas: reutiliza el fast-path determinista
    // (misma detección y plantillas, datos reales del ToolExecutor).
    const fast = await tryFastPath(userId, message, deps);
    if (fast) return fast.reply;
  } catch (error) {
    // Un fallo de BD en modo básico degrada al mensaje genérico, nunca lanza.
    console.error('Modo básico: fallo consultando la BD:', error);
  }

  return BASIC_UNAVAILABLE;
}
