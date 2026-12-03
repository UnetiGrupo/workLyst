# Spec 001 — Módulo de Tareas (Kanban)

## Contexto

Módulo de gestión de tareas dentro de un proyecto, presentado como tablero Kanban con columnas por estado. Consume el contrato REST existente del backend (endpoints de `/api/projects/:projectId/tasks` y `/api/tasks/:id`) sin modificarlo.

El usuario accede desde la lista de proyectos (`/projects`) haciendo click en una tarjeta, lo que lo lleva a `/projects/$projectId`. Ahí ve un tablero con columnas fijas por status del sistema (Pendiente, En Progreso, Completada, Vencida), puede crear tareas, moverlas entre columnas con drag & drop y ver/editar su detalle en un modal.

**Restricciones de constitution que moldean el diseño:**
- Backend no se toca — solo consumo del contrato existente.
- Lógica en hooks/servicios puros, UI solo renderiza.
- Zod en todos los bordes API; sin `any` implícito.
- Tests obligatorios por componente público y función pura.

---

## Historias de usuario

### HU-01: Navegar al tablero Kanban de un proyecto

Como miembro de un proyecto quiero acceder a una ruta `/projects/$projectId` que muestre el tablero Kanban con las tareas agrupadas por estado, para ver de un vistazo el estado del trabajo.

**Criterios:**

- [x] **AC-1.1:** Existe la ruta `/projects/$projectId` registrada en TanStack Router (file-based: `routes/projects/$projectId.tsx`).
- [x] **AC-1.2:** Al cargar, se ejecutan en paralelo `GET /api/projects/:id` y `GET /api/projects/:projectId/tasks`. Mientras cargan se muestra un skeleton de columnas.
- [x] **AC-1.3:** El header del tablero muestra el nombre del proyecto, su status (badge "Activo"/"Finalizado") y el nombre del owner.
- [x] **AC-1.4:** Las tareas se agrupan en columnas según `status_key` del sistema: `pending` → "Pendiente", `in_progress` → "En Progreso", `completed` → "Completada", `overdue` → "Vencida".
- [x] **AC-1.5:** Cada columna muestra su nombre, el color del status (dot/badge), y el count de tareas en esa columna.
- [x] **AC-1.6:** Cada tarjeta muestra: título, nombre del asignado (avatar fallback con inicial si no hay), y fecha límite formateada (relative si < 7 días, date absoluta si no).
- [x] **AC-1.7:** Si el proyecto no existe o el usuario no tiene acceso → estado de error con mensaje y botón "Volver a proyectos".
- [x] **AC-1.8:** Si el proyecto existe pero no tiene tareas → estado vacío por columna con mensaje "Sin tareas" y CTA para crear.
- [x] **AC-1.9:** La columna "Vencida" es de solo lectura visual (las tareas vencidas se marcan automáticamente por el backend; el usuario no las mueve ahí manualmente).
- [x] **AC-1.10:** Las tareas dentro de cada columna se ordenan por `created_at DESC` (más recientes primero).

---

### HU-02: Crear tareas desde el Kanban

Como miembro de un proyecto quiero poder crear tareas directamente desde el tablero Kanban, para agregar trabajo nuevo sin salir de la vista principal.

**Criterios:**

- [x] **AC-2.1:** Cada columna (excepto "Vencida") tiene un botón "+ Agregar tarea" en la parte inferior o superior de la columna.
- [x] **AC-2.2:** Al hacer click se despliega un inline form dentro de la columna con un input de título (requerido) y un botón "Crear". El input recibe focus automático.
- [x] **AC-2.3:** La tarea se crea con `POST /api/projects/:projectId/tasks` enviando `titulo`, y el `status_id` corresponde a la columna donde se creó (pendiente por defecto si es la primera columna, o el que corresponda).
- [x] **AC-2.4:** Optimistic UI: la tarjeta aparece inmediatamente en la columna con un estado "pending" visual (opacity reducida) hasta que el backend confirma.
- [x] **AC-2.5:** Si el backend responde error → rollback de la tarjeta y toast de error con mensaje.
- [x] **AC-2.6:** Presionar Escape o click fuera del inline form sin crear → descarta el form.
- [x] **AC-2.7:** Título vacío → botón "Crear" deshabilitado.

---

### HU-03: Mover tareas entre columnas con drag & drop

Como miembro de un proyecto quiero arrastrar una tarjeta de una columna a otra para cambiar su estado de forma visual e intuitiva.

**Criterios:**

- [x] **AC-3.1:** Las tarjetas son "draggables". Al arrastrar se muestra un preview/ghost de la tarjeta siguiendo el cursor.
- [x] **AC-3.2:** Al soltar sobre otra columna, se ejecuta `PUT /api/tasks/:id` con el `status_id` de la columna destino.
- [x] **AC-3.3:** Optimistic UI: la tarjeta se mueve inmediatamente a la columna destino; si el backend falla → rollback a la columna original y toast de error.
- [x] **AC-3.4:** No se puede arrastrar a la columna "Vencida" (es de solo lectura, el sistema marca tareas como vencidas automáticamente).
- [x] **AC-3.5:** Al soltar sobre la misma columna de origen → no se hace ningún request al backend (no-op).
- [x] **AC-3.6:** Durante el drag, la columna destino muestra un highlight visual (borde o fondo sutil) indicando que es un drop target válido.
- [x] **AC-3.7:** Accesibilidad: además de drag con mouse, se soporta keyboard drag (space para agarrar, flechas para mover, space/enter para soltar) usando `@dnd-kit/core`.
- [x] **AC-3.8:** En mobile/touch el drag funciona con touch events (dnd-kit lo soporta nativamente).

---

### HU-04: Ver y editar detalle de tarea en modal

Como miembro de un proyecto quiero hacer click en una tarjeta para abrir un modal con su detalle completo y editar sus campos, para gestionar la información de la tarea sin salir del tablero.

**Criterios:**

- [x] **AC-4.1:** Click en una tarjeta → abre un modal centrado con overlay oscuro. No cambia la URL.
- [x] **AC-4.2:** El modal muestra: título (editable inline), descripción (textarea editable), asignado (select con miembros del proyecto), fecha límite (date picker), status actual (badge no editable desde aquí — se cambia con drag).
- [x] **AC-4.3:** Los cambios se guardan con `PUT /api/tasks/:id`. Cada campo se guarda individualmente al hacer blur o change (depending on field type), no hay botón "Guardar" global.
- [x] **AC-4.4:** Si la edición falla → toast de error y el campo revierte a su valor anterior.
- [x] **AC-4.5:** El modal tiene un botón "Eliminar tarea" que abre un sub-dialog de confirmación. Al confirmar → `DELETE /api/tasks/:id` y cierra el modal.
- [x] **AC-4.6:** Cerrar el modal: botón X, click en overlay, o tecla Escape.
- [x] **AC-4.7:** El modal muestra la fecha de creación y última actualización de la tarea en formato legible.
- [x] **AC-4.8:** Focus trap dentro del modal. Al abrir, focus en el título. Al cerrar, focus vuelve a la tarjeta que lo abrió.

---

## Decisiones técnicas clave

### API client y tipos
- Nuevo módulo `src/lib/tasks/` con: `types.ts` (Zod schemas + tipos derivados), `api.ts` (funciones de fetch con validación Zod en respuesta), `mappers.ts` (transformar respuesta del backend a tipos del frontend).
- El API client reutiliza el helper `src/lib/api.ts` existente para headers (API Key + JWT).
- Los tipos del backend usan nombres en español en el request (`titulo`, `descripcion`, `asignado_a`, `fecha_limite`) pero el frontend los mapea a nombres en inglés internamente (`title`, `description`, `assignedTo`, `dueDate`).

### Estado
- Hook `useProjectBoard(projectId)` para el estado completo del tablero: proyecto + tareas agrupadas por status.
- Hook `useTaskMutations(projectId)` para las mutaciones (crear, actualizar status, actualizar campos, eliminar) con optimistic updates.
- Estado de tareas local al componente de la ruta; no necesita store global (Zustand) porque es efímero a la vista.

### Drag & drop
- Librería: **`motion`** (ya instalada, `^13.4.6`) — `useDragControls` + `layout` animations para drag & drop entre columnas, sin dependencias adicionales.
- Cada columna es un drop target. Cada tarjeta tiene `layout` + `drag` de Motion para animar el movimiento entre columnas.

### Endpoints del backend consumidos
| Método | Endpoint | Uso |
|--------|----------|-----|
| GET | `/api/projects/:id` | Datos del proyecto |
| GET | `/api/projects/:projectId/tasks` | Tareas con status detail |
| POST | `/api/projects/:projectId/tasks` | Crear tarea |
| PUT | `/api/tasks/:id` | Actualizar tarea (cambio status, editar campos) |
| DELETE | `/api/tasks/:id` | Eliminar tarea |
| PATCH | `/api/tasks/:id/assign` | (Opcional, reemplazable por PUT) |

### Estructura de archivos nueva
```
src/
├── routes/
│   └── projects/
│       └── $projectId.tsx          # Ruta dinámica del tablero
├── lib/
│   └── tasks/
│       ├── types.ts                # Zod schemas + tipos
│       ├── api.ts                  # Funciones de fetch
│       └── mappers.ts              # Mappers backend ↔ frontend
├── hooks/
│   ├── use-project-board.ts        # Estado del tablero
│   └── use-task-mutations.ts       # Mutaciones con optimistic UI
└── components/
    └── tasks/
        ├── kanban-board.tsx        # Board contenedor (DndContext)
        ├── kanban-column.tsx       # Columna (Droppable)
        ├── task-card.tsx           # Tarjeta (Draggable)
        ├── task-inline-form.tsx    # Form inline para crear
        ├── task-detail-modal.tsx   # Modal de detalle/edición
        └── task-delete-dialog.tsx  # Confirmación de eliminación
```

### Fuera de scope
- **Vista de lista/tabla** — futuro toggle, no entra aquí.
- **Posición manual (campo `position`)** — requeriría cambio en backend; fuera de scope.
- **Statuses personalizados** — el backend los soporta pero el frontend solo consume los del sistema en este módulo.
- **Filtros dentro del Kanban** — (por asignado, por fecha). Futuro.
- **Notificaciones en tiempo real / WebSockets** — no entra.
- **Comentarios en tareas** — futuro módulo.
- **Subtareas / checklists** — futuro.
- **Asignación múltiple** — el backend solo soporta un `assigned_to`.
- **Adjuntar archivos** — futuro.

---

## Registro (al cerrar el módulo)

- Commits: (pendiente)
- ACs: (pendiente)
- Notas de cierre: (pendiente)
