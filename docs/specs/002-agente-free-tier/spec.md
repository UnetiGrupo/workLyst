# Spec 002 — Agente IA free-tier: resiliencia, memoria y cuota

> **Supersede:** la infraestructura de proveedores de `001-agente-ia` (HU-01 y la sección "Modelo de rotación"). Las HU-02 a HU-05 de la 001 (tools, creación, asignación y descripciones) siguen vigentes y no se re-implementan aquí.
>
> **Backlog:** N/A (proyecto universitario).

## Contexto

El agente de WorkLyst hoy rota en round-robin entre tres proveedores gratuitos en cada llamada. Eso optimiza cupo, pero hace la latencia y la calidad impredecibles, no recuerda la conversación y puede gastar hasta 5 llamadas al LLM por mensaje. Además, si un proveedor falla o se agota la cuota, el usuario recibe un 503 y la app deja de ser útil.

Este módulo cambia la estrategia: **un proveedor primario + fallbacks ante fallo**, respuestas en streaming, memoria de sesión, menos llamadas por mensaje y degradación elegante cuando no hay cuota. Todo debe funcionar con free tiers ($0) y sobre un VPS de una sola instancia. El backend seguirá siendo local durante el desarrollo.

Restricciones heredadas: `/api/agent` exige API Key + JWT; el agente solo opera sobre datos del `userId` autenticado; el código vive en `apps/backend/src/services/agent/`; código en inglés, respuestas en español.

---

## Historias de usuario

### HU-01: Respuesta garantizada y proveedor elegido con datos

Como usuario quiero que el agente me responda aunque un proveedor esté caído o sin cuota, para no ver errores 503 ni esperas eternas.

**Criterios:**
- [ ] El `ModelRouter` usa `AGENT_PRIMARY` y prueba `AGENT_FALLBACKS` en orden **solo ante error, timeout o 429**; en éxito no rota de proveedor.
- [ ] Cada llamada al LLM tiene timeout propio (`AGENT_REQUEST_TIMEOUT_MS`, default 30000) con `AbortController`; el timeout total de la petición sigue en `AGENT_TIMEOUT_MS` (default 120000). Nota: los valores originales (15s/30s) se aumentaron para soportar operaciones complejas con múltiples tool calls encadenadas (crear proyecto + asignar miembros + crear tareas + asignar tareas).
- [ ] Un 429/5xx pone al proveedor en cooldown hasta el `Retry-After` recibido o `AGENT_COOLDOWN_MS` (default 60000); no se le vuelve a llamar antes de ese momento.
- [ ] Si el primario falla, el usuario recibe la respuesta del fallback sin error visible y la respuesta incluye `provider` y `model` realmente usados.
- [ ] Si el proveedor falla a mitad del loop de tools, el loop se reinicia desde el último mensaje de usuario con el siguiente proveedor (máximo 2 reinicios), descartando tool calls parciales para no mezclar formatos entre SDKs.
- [ ] Cada request escribe un log JSON (`requestId`, `userId` hasheado, `sessionId`, `provider`, `model`, `iterations`, `toolCalls`, `latencyMs`, `mode`, `error`) en `logs/agent.jsonl`.
- [ ] Existe `pnpm agent:eval` con 15–20 prompts dorados que corre contra un provider mock por defecto (sin gastar cuota) y contra proveedores reales con `--live`; reporta tool elegida, args correctos, iteraciones y latencia.
- [ ] Tests unitarios con provider mock que simula éxito, timeout, 429 y fallo total.

### HU-02: El agente recuerda la conversación

Como usuario quiero que el agente mantenga el hilo entre mensajes para no repetir contexto y poder confirmar acciones con un "sí, aplícala".

**Criterios:**
- [ ] `POST /api/agent/chat` acepta `sessionId` opcional; si no viene, el backend crea la sesión y lo devuelve en la respuesta.
- [ ] Los mensajes de usuario y las respuestas finales del agente se persisten por `session_id` y `user_id` en `agent_messages`.
- [ ] Al LLM se le envían los últimos `AGENT_HISTORY_WINDOW` mensajes (default 10). El resumen opcional (`AGENT_HISTORY_SUMMARY=true`) se actualiza cada 10 mensajes; por defecto está desactivado para no gastar cuota.
- [ ] El historial que se reenvía entre requests contiene solo texto de `user` y `assistant`: nunca se reproducen tool calls/tool results de un request anterior, para evitar IDs incompatibles entre proveedores.
- [ ] Un follow-up como "sí, aplícala" después de una propuesta de descripción ejecuta `update_project`/`update_task` en la misma sesión (test end-to-end).
- [ ] Un usuario no puede leer ni continuar la sesión de otro: `sessionId` ajeno responde 404 aunque el JWT sea válido.
- [ ] El frontend conserva el `sessionId` en memoria de la pestaña y muestra el historial al reabrir el chat durante la sesión.
- [ ] Al iniciar el backend se eliminan sesiones/mensajes con más de 30 días.

### HU-03: El agente responde en vivo

Como usuario quiero ver la respuesta mientras se genera para percibir el agente como rápido aunque el proveedor tarde.

**Criterios:**
- [ ] `POST /api/agent/chat/stream` responde `text/event-stream` con eventos: `meta` (`sessionId`, `provider`, `model`), `token` (delta de texto), `tool` (`name`, `status`, `args?` — argumentos contextuales para labels específicos), `done` (`reply`, `provider`, `toolCallsUsed`, `mode`) y `error`.
- [ ] El primer evento `token` llega en menos de 2 s en condiciones normales (p50 local) para una pregunta conversacional.
- [ ] `LLMProvider` expone `chatStream()`; Google y los proveedores OpenAI-compatible lo implementan. Si un proveedor no lo soporta, se usa `chat()` y se emite la respuesta completa en un solo `token`.
- [ ] El frontend usa `fetch` + `ReadableStream` (no axios) y renderiza los tokens progresivamente; en eventos `tool` muestra un timeline de progreso con labels contextuales (ej: "Creando proyecto 'Sitio Web'...") y estados visuales (running/done/error).
- [ ] Si el stream falla antes del primer token, el frontend reintenta una vez con `POST /api/agent/chat`.
- [ ] `POST /api/agent/chat` sigue existiendo y devuelve el mismo contrato que hoy, para compatibilidad.

### HU-04: Menos llamadas por mensaje

Como usuario quiero respuestas rápidas y que mi uso no agote la cuota del proyecto.

**Criterios:**
- [ ] Las consultas de lectura simples ("qué proyectos tengo", "mis tareas pendientes", "tareas del proyecto X") se responden por **fast-path determinista** (DB + plantilla, sin LLM) y devuelven `provider: "fastpath"`.
- [ ] El fast-path solo actúa si no hay verbo de acción (`crea`, `mejora`, `asigna`, `actualiza`, `agrega`); en caso contrario va al LLM.
- [ ] `create_task` acepta `projectName` y `assigneeName` además de `projectId`/`assignedTo`; el servidor resuelve ambos. Si hay 0 o varios candidatos, devuelve el error/candidatos al modelo en la misma iteración.
- [ ] `create_project` valida duplicados por nombre en el servidor antes de crear (sin ida y vuelta extra al LLM).
- [ ] `AGENT_MAX_ITERATIONS` se mantiene en default **5**. Nota: el usuario acordó mantener el default en 5 para permitir loops más largos en operaciones complejas (excepción acordada en la auditoría de la spec 002). Al agotarse, el agente responde con lo ejecutado y un mensaje claro en vez de fallar.
- [ ] `improve_description` deja de ser un tool call: se ejecuta como paso posterior cuando el usuario lo pide y no consume una iteración adicional del loop.
- [ ] Los resultados de `list_projects` y `buscarUsuarios` se cachean 10 s por usuario (`AGENT_CACHE_TTL_MS`) y se invalidan al crear/actualizar/agregar miembro.
- [ ] Test: "qué proyectos tengo" ejecuta 0 llamadas al LLM; "crea una tarea X en el proyecto Y para Juan" se resuelve en ≤2 iteraciones.

### HU-05: La app sigue siendo útil sin cuota

Como usuario quiero que la app me siga mostrando mis proyectos y tareas cuando la IA no esté disponible, en vez de romperse.

**Criterios:**
- [ ] `QuotaGuard` aplica `AGENT_DAILY_LIMIT_PER_USER` (default 40) y `AGENT_GLOBAL_DAILY_LIMIT` (default 500); al superarlos no se llama al LLM.
- [ ] Los contadores se persisten en `agent_usage` por usuario y día (resetean a medianoche en la zona configurada) y sobreviven reinicios del backend.
- [ ] Si se agota la cuota o fallan todos los proveedores, las intenciones de lectura responden 200 con `{ reply, mode: "basic", provider: "fallback-db" }` usando DB + plantilla.
- [ ] En modo básico, las intenciones de escritura (crear, actualizar, asignar, mejorar) **no se ejecutan**: responden 200 con un mensaje claro para reintentar en unos minutos.
- [ ] El frontend muestra un badge "Modo básico" y deshabilita los botones de creación/mejora mientras `mode === "basic"`.
- [ ] Se registra `quota_exceeded` con `userId` hasheado y alcance (`user` | `global`) en `logs/agent.jsonl`.
- [ ] Test: con el límite agotado, "qué proyectos tengo" sigue devolviendo datos reales; "crea un proyecto" no crea nada.

---

## Decisiones técnicas clave

### Proveedores

| Rol | Proveedor | Uso |
|-----|-----------|-----|
| Primario | Google Gemini Flash (AI Studio) | Mejor function calling gratuito, streaming nativo |
| Fallback 1 | Groq | Baja latencia cuando Gemini da 429/timeout |
| Fallback 2 | OpenRouter (`:free`) | Último recurso y banco de pruebas de modelos |
| Tests | `MockProvider` | Evals y tests sin cuota ni red |

No se implementa IA local (Ollama): ni la máquina de desarrollo ni el VPS gratuito la sostienen. El `ProviderRotator` se reemplaza por `ModelRouter`; se elimina el round-robin.

### Variables de entorno

```env
AGENT_PRIMARY=google
AGENT_FALLBACKS=groq,openrouter

GEMINI_API_KEY=
GROQ_API_KEY=
OPENROUTER_API_KEY=

AGENT_MODEL_GOOGLE=gemini-2.5-flash
AGENT_MODEL_GROQ=llama-3.3-70b-versatile
AGENT_MODEL_OPENROUTER=meta-llama/llama-3.3-70b-instruct:free

# Default real: 5. El usuario acordó mantener 5 para permitir loops más
# largos en operaciones complejas (excepción acordada en la auditoría).
# Default real: 5. El usuario acordó mantener 5 para permitir loops más
# largos en operaciones complejas (excepción acordada en la auditoría).
AGENT_MAX_ITERATIONS=5
# Timeouts aumentados para soportar operaciones complejas (crear proyecto + asignar miembros + crear tareas + asignar tareas)
AGENT_REQUEST_TIMEOUT_MS=30000
AGENT_TIMEOUT_MS=120000
AGENT_COOLDOWN_MS=60000

AGENT_DAILY_LIMIT_PER_USER=40
AGENT_GLOBAL_DAILY_LIMIT=500
AGENT_QUOTA_TIMEZONE=UTC

AGENT_HISTORY_WINDOW=10
AGENT_HISTORY_SUMMARY=false
AGENT_CACHE_TTL_MS=10000
```

> Los IDs de modelo y los límites exactos de cada free tier se verifican en su consola al implementar; cambian con frecuencia.

### Tablas nuevas (se agregan a `inicializarTablas`)

- **`agent_sessions`**: `id VARCHAR(36) PK`, `user_id VARCHAR(36) NOT NULL`, `summary TEXT`, `created_at`, `updated_at`. FK a `users(id)` con `ON DELETE CASCADE`.
- **`agent_messages`**: `id VARCHAR(36) PK`, `session_id VARCHAR(36) NOT NULL`, `role VARCHAR(20) NOT NULL` (`user|assistant|tool|system`), `content TEXT`, `tool_calls TEXT` (JSON), `tool_call_id VARCHAR(100)`, `name VARCHAR(100)`, `created_at`. FK a `agent_sessions(id)` con `ON DELETE CASCADE`.
- **`agent_usage`**: `id VARCHAR(36) PK`, `user_id VARCHAR(36) NOT NULL`, `day DATE NOT NULL`, `calls INTEGER DEFAULT 0`, `tokens_in INTEGER DEFAULT 0`, `tokens_out INTEGER DEFAULT 0`, `UNIQUE(user_id, day)`. El límite global se calcula sumando el día.

### Contrato de proveedor

`LLMProvider` pasa a tener `chat(messages, tools, options)` y `chatStream(...)`, ambos con `AbortSignal` y devolviendo `usage` (`tokensIn`, `tokensOut`) cuando el proveedor lo entregue. `ModelRouter` concentra selección, timeout, cooldown y fallback; ningún provider conoce a los demás.

### Fast-path (sin LLM)

Intenciones cubiertas en v1: `list_projects` y `list_tasks` (incluye "pendientes"). La detección es por keywords/regex en español sobre el mensaje normalizado; si hay verbo de acción, se deriva al LLM. La respuesta se arma con `ToolExecutor` + plantilla en español. No cubre ambigüedad ni follow-ups: esos van al LLM.

### Evals

`scripts/agentEval.ts` define 15–20 prompts con la tool y args esperados (consulta, creación, asignación ambigua, follow-up, modo básico). Corre con `MockProvider` por defecto y con `--live` contra los providers configurados. Reporta: tool correcta (sí/no), args correctos (sí/no), iteraciones, latencia y costo estimado. El resultado se anota en `AGENT_OPTIMIZATIONS.md`.

### VPS y estado

Con una sola instancia, cooldown, caché y quota pueden vivir en memoria + DB. Si en el futuro se escala a varias instancias, cooldown/caché se mueven a Redis; queda fuera de este spec.

### Seguridad y datos

- Los free tiers pueden usar los datos para entrenar: la demo usa datos ficticios, no datos reales de usuarios.
- `userId` nunca se escribe en claro en logs (hash).
- El historial y la cuota se filtran siempre por `user_id`; el `sessionId` ajeno responde 404.

---

## Fuera de scope

- **IA local (Ollama)** y embeddings/RAG sobre documentos.
- **Tier pago, billing o gateway de pago** (OpenRouter como gateway comercial).
- **Escalado multi-instancia / Redis**.
- **Nuevas tools** más allá de las de la 001 (grupos, archivos, imágenes, voz).
- **Rediseño del chat**; solo se agrega streaming, historial y badge de modo básico.
- **Rotación round-robin** entre proveedores (se elimina a propósito).
- **Resumen automático de historial activado por defecto** (queda detrás de flag).

---

## Registro (al cerrar el módulo)

- Commits: _pendiente_
- ACs: _pendiente_
- Modelo primario elegido por evals: _pendiente_
- Notas de cierre: _pendiente_
