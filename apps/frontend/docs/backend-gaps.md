# Pendientes del backend

## Finalización automática de proyectos

El backend entrega el total de tareas y cuántas están completadas, pero no actualiza automáticamente el estado del proyecto cuando todas se completan. El endpoint `PATCH /api/projects/:id/finish` solo permite finalizarlo manualmente al creador; no existe una operación para reactivarlo si una tarea deja de estar completada.

Para soportar el ciclo automático, el backend debe finalizar el proyecto al completar todas sus tareas y reactivarlo cuando corresponda.

## Tareas vencidas

`overdue` no debe ser un estado de tarea. El backend debe exponer `isOverdue` como booleano derivado de la fecha límite (`due_date`): `true` cuando esa fecha ya pasó. Así, el vencimiento es una condición de la tarea, no una columna/estado del flujo de trabajo.
