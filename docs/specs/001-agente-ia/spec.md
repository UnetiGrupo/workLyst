# Spec 001 — Agente IA conversacional con rotación de proveedores

> **Estado:** la infraestructura de proveedores (HU-01 y "Modelo de rotación") queda **superseded** por [`002-agente-free-tier`](../002-agente-free-tier/spec.md). Las HU-02 a HU-05 siguen vigentes.

## Contexto

WorkLyst necesita un asistente inteligente accesible desde el backend (y consumible desde el frontend) que permita al usuario interactuar con sus proyectos y tareas en lenguaje natural: consultar qué proyectos tiene, ver sus tareas, crear proyectos con descripciones mejoradas por IA, crear tareas asignándolas a personas por nombre, y pedirle al agente que refine descripciones vagas de proyectos o tareas existentes.

El sistema rota entre múltiples proveedores de LLM gratuitos (Groq, OpenRouter, Cerebras) en round-robin para maximizar el crédito disponible y evitar agotar un solo proveedor.

**Restricciones heredadas:**
- El endpoint vive bajo `/api/agent` y requiere API Key global + JWT de usuario.
- El agente opera solo sobre datos del usuario autenticado (no puede ver proyectos/tareas de otros).
- Todo el código del agente vive en `apps/backend/src/services/agent/` (capa de servicio, no controladores gordos).
- Idioma: código en inglés, respuestas del agente en español.

---

## Historias de usuario

### HU-01: Infrastruktur del agente — chat básico con rotación de proveedores

> **Superseded por la spec 002.** El round-robin se reemplaza por `ModelRouter` (primario + fallbacks, timeouts y cooldown). Se conservan el endpoint, los headers de auth y el system prompt.

Como usuario autenticado quiero enviar un mensaje de texto al agente y recibir una respuesta en español para poder conversar con el asistente de WorkLyst.

**Criterios:**
- [ ] `POST /api/agent/chat` acepta `{ message: string }` y responde con `{ reply: string, provider: string }` indicando qué proveedor se usó.
- [ ] El endpoint requiere header `x-api-key` válido + `Authorization: Bearer <jwt>`. Sin ambos, responde 401/403.
- [ ] Existen tres proveedores implementados: `GoogleProvider`, `OpenRouterProvider` y `MistralProvider`. Cada uno tiene su API key en variables de entorno (`GEMINI_API_KEY`, `OPENROUTER_API_KEY`, `MISTRAL_API_KEY`).
- [ ] El `ProviderRotator` alterna entre proveedores disponibles en round-robin. Si un proveedor falla (error HTTP, timeout), marca fallo y cae al siguiente automáticamente.
- [ ] El system prompt define al agente como asistente de WorkLyst, responde siempre en español, y es conciso.
- [ ] Si todos los proveedores fallan, responde 503 con mensaje `"No hay proveedores de IA disponibles en este momento"`.
- [ ] El historial de conversación se mantiene en memoria por sesión (array de mensajes) durante la vida de la petición (sin persistencia de historial entre requests en esta HU).

### HU-02: Consultar proyectos y tareas del usuario

Como usuario quiero preguntarle al agente "qué proyectos tengo" o "qué tareas tengo pendientes" para que me responda con datos reales de mi cuenta.

**Criterios:**
- [ ] El agente tiene definida la tool `list_projects` que invoca `obtenerProyectosUsuario(userId)` y devuelve nombre, estado y fecha de los proyectos.
- [ ] El agente tiene definida la tool `list_tasks` que acepta `projectId` (opcional) e invoca `obtenerTareasPorProyecto` o una query equivalente por usuario, devolviendo título, estatus y asignado.
- [ ] Si el usuario pregunta "qué proyectos tengo", el agente llama a `list_projects` y formatea la respuesta en español con los datos reales.
- [ ] Si el usuario pregunta "qué tareas tengo", el agente lista tareas de todos sus proyectos. Si especifica proyecto ("tareas de Redesign"), primero resuelve el proyecto por nombre y luego lista.
- [ ] Si el usuario no tiene proyectos o tareas, el agente responde con un mensaje amable indicando que no hay datos ("Aún no tienes proyectos" / "No tienes tareas pendientes").
- [ ] Las tools solo devuelven datos del `userId` autenticado. No es posible consultar datos de otro usuario.

### HU-03: Crear proyectos con descripción mejorada por IA

Como usuario quiero decirle al agente "crea un proyecto llamado Web Redesign para rediseñar la landing" y que el agente cree el proyecto con una descripción mejorada y profesional.

**Criterios:**
- [ ] El agente tiene definida la tool `create_project` que acepta `name` (requerido) y `description` (opcional) e invoca `crearProyecto`.
- [ ] Si el usuario da una descripción vaga o muy corta (menos de 20 caracteres), el agente la expande automáticamente a una descripción profesional y detallada (2-4 oraciones) antes de crear el proyecto.
- [ ] Si el usuario no da descripción, el agente genera una basándose en el nombre del proyecto.
- [ ] Si el usuario da una descripción detallada (20+ caracteres), el agente la usa tal cual, sin modificarla.
- [ ] Después de crear, el agente confirma al usuario con el nombre del proyecto, la descripción final usada, y el ID.
- [ ] Si ya existe un proyecto con el mismo nombre para ese usuario, el agente pregunta si quiere crearlo con otro nombre o actualizar el existente (no crea duplicado).
- [ ] El proyecto se crea con `owner_id = userId` del token y el usuario se agrega como miembro automáticamente (comportamiento existente de `crearProyecto`).

### HU-04: Crear tareas y asignarlas por nombre de persona

Como usuario quiero decirle "crea una tarea de diseñar el hero para el proyecto Web Redesign y asígnasela a Juan" y que el agente cree la tarea correctamente.

**Criterios:**
- [ ] El agente tiene definida la tool `create_task` que acepta `projectId`, `title`, `description` (opcional), `assignedTo` (userId, opcional), y `dueDate` (opcional).
- [ ] El agente tiene definida la tool `resolve_user_name` que busca usuarios por nombre (usando `buscarUsuarios` con filtro de nombre) y devuelve resultados candidatos.
- [ ] Si el usuario dice "asígnasela a Juan", el agente primero llama `resolve_user_name("Juan")`. Si encuentra exactamente uno, lo usa. Si encuentra varios, pregunta al usuario cuál. Si no encuentra ninguno, informa que no existe ese usuario.
- [ ] Si el usuario menciona un proyecto por nombre ("del proyecto Web Redesign"), el agente resuelve el proyecto buscando en `obtenerProyectosUsuario` por nombre antes de crear la tarea.
- [ ] Si el proyecto no existe o el usuario no tiene acceso, el agente informa el error claramente.
- [ ] Después de crear, el agente confirma con título, proyecto, persona asignada (nombre, no ID), y fecha límite si aplica.
- [ ] La tool `create_task` valida que el `projectId` pertenezca al usuario autenticado antes de crear (no se pueden crear tareas en proyectos ajenos).

### HU-05: Mejorar descripciones de proyectos y tareas existentes

Como usuario quiero pedirle al agente "mejora la descripción del proyecto Web Redesign" para que el agente use IA para generar una descripción más profesional y actualizarla en la base de datos.

**Criterios:**
- [ ] El agente tiene definida la tool `improve_description` que acepta `entityType` ("project" | "task"), `entityId`, y opcionalmente `context` (texto adicional del usuario).
- [ ] Si el usuario dice "mejora la descripción del proyecto X", el agente resuelve el proyecto por nombre, lee la descripción actual, y genera una versión mejorada usando el LLM directamente (no como tool call, sino como paso de transformación dentro del agente).
- [ ] La descripción mejorada es 2-4 oraciones, profesional, clara y en español. No inventa funcionalidades que no existan; solo expande y profesionaliza el texto original.
- [ ] Si la entidad no tiene descripción, el agente genera una desde cero basándose en el nombre.
- [ ] El agente muestra al usuario la descripción propuesta antes de guardarla (formato: "Propuesta: [texto]. ¿La aplico?"). En esta implementación el agente incluye la descripción mejorada en su respuesta de texto y el frontend puede mostrarla; la actualización se confirma en la misma petición si el usuario así lo indica en un mensaje de seguimiento ("sí, aplícala").
- [ ] Funciona tanto para proyectos (`actualizarProyecto`) como para tareas (`actualizarTarea`).
- [ ] Si el usuario confirma ("sí", "aplícala", "dale"), el agente llama la tool de update correspondiente y confirma que se actualizó.

---

## Decisiones técnicas clave

### Estructura de archivos nueva

```
apps/backend/src/services/agent/
├── AgentService.ts              ← Orquestador: loop de mensajes + tool calls
├── providers/
│   ├── types.ts                 ← Interfaces LLMProvider, Message, ToolDefinition, LLMResponse
│   ├── ProviderRotator.ts       ← Round-robin con fallback ante errores
│   ├── GoogleProvider.ts        ← Implementación para Google AI Studio (@google/genai)
│   ├── OpenRouterProvider.ts    ← Implementación para OpenRouter (SDK openai, base URL custom)
│   └── MistralProvider.ts       ← Implementación para Mistral AI (SDK openai, base URL custom)
├── tools/
│   ├── definitions.ts           ← Array de tool schemas (lo que el LLM ve)
│   └── ToolExecutor.ts          ← Switch que mapea tool name → llamada a modelo existente
└── prompts/
    └── system.ts                ← System prompt del agente
```

### Variables de entorno nuevas

```env
# Agente IA — Proveedores
GEMINI_API_KEY=                   # https://aistudio.google.com/apikey
OPENROUTER_API_KEY=               # https://openrouter.ai/keys
MISTRAL_API_KEY=                  # https://console.mistral.ai/api-keys

# Modelos por proveedor
AGENT_MODEL_GOOGLE=gemini-2.0-flash-exp
AGENT_MODEL_OPENROUTER=meta-llama/llama-3.3-70b-instruct:free
AGENT_MODEL_MISTRAL=mistral-small-latest

# Config general del agente
AGENT_MAX_ITERATIONS=5
AGENT_TIMEOUT_MS=30000
```

### Paquetes nuevos

```bash
pnpm --filter @worklyst/backend add openai @google/genai
```

> **Nota:** Google AI Studio usa su propio SDK oficial (`@google/genai`). OpenRouter y Mistral son compatibles con el SDK de `openai` cambiando la `baseURL`. Esto minimiza dependencias y complejidad.

### Compatibilidad de SDKs

| Proveedor | SDK | Base URL |
|-----------|-----|----------|
| Google AI Studio | `@google/genai` | Nativo de Google |
| OpenRouter | `openai` | `https://openrouter.ai/api/v1` |
| Mistral AI | `openai` | `https://api.mistral.ai/v1` |

### Modelos seleccionados

| Proveedor | Modelo | Por qué |
|-----------|--------|---------|
| Google | `gemini-2.0-flash-exp` | Gratis, function calling nativo, ~15 RPM, 1M tokens/día. Excelente en español. |
| OpenRouter | `meta-llama/llama-3.3-70b-instruct:free` | Modelo gratuito de OpenRouter, function calling sólido. |
| Mistral | `mistral-small-latest` | Buena calidad en español, function calling nativo, tier gratuito generoso. |

### Contrato del endpoint

**Request:**
```
POST /api/agent/chat
Headers: x-api-key, Authorization: Bearer <jwt>
Body: { "message": "string" }
```

**Response (200):**
```json
{
  "reply": "Texto de respuesta del agente en español",
  "provider": "groq",
  "toolCallsUsed": ["list_projects", "create_task"]
}
```

**Response (503):**
```json
{ "error": "No hay proveedores de IA disponibles en este momento" }
```

### Modelo de rotación

> **Superseded por la spec 002:** se reemplaza por primario + fallbacks con timeout por llamada y cooldown; no hay rotación en caso de éxito.

```
Round-robin simple: índice global que avanza con cada petición.
Si el provider seleccionado lanza error → fallback al siguiente en la misma petición.
Si todos fallan → 503.
```

No se necesita health-check proactivo; el fallback es reactivo por petición.

### Seguridad

- El agente **nunca** recibe el SQL ni acceso directo a la BD; solo invoca tools a través de `ToolExecutor`.
- Cada tool recibe el `userId` del middleware de auth y lo usa como filtro obligatorio.
- No se exponen API keys de proveedores al frontend; todas las llamadas al LLM ocurren en el backend.
- Rate limit del endpoint: hereda el rate limiter global (`RATE_LIMIT_MAX=100` por ventana).

### Fuera de scope

- **Streaming SSE / Server-Sent Events:** esta HU usa respuesta completa (no streaming). El streaming queda para una iteración futura.
- **Persistencia de historial de conversación:** cada petición es independiente (sin memoria entre mensajes). Historial por sesión queda para spec futuro.
- **Frontend de chat:** este spec cubre solo el backend. El componente de UI se hace en un spec separado.
- **Más proveedores (SambaNova, Together, Nvidia NIM, Cerebras):** la arquitectura los soporta (interfaz `LLMProvider`), pero solo se implementan los 3 providers principales en este spec. Agregar más es trivial después.
- **Upload de archivos o imágenes al agente.**
- **Acciones sobre grupos** (crear grupos, agregar miembros). Solo proyectos y tareas.

---

## Registro (al cerrar el módulo)

- Commits: _pendiente_
- ACs: _pendiente_
- Notas de cierre: _pendiente_
