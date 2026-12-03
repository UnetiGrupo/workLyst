# Constitution — Worklyst Frontend

## Propósito
Este documento define las reglas innegociables de arquitectura, producto y proceso del frontend de Worklyst. Ningún agente humano o IA puede violarlas sin aprobación explícita.

## Principios de Producto

1. **IA como corazón, no como añadido.** El agente de IA es el punto de entrada principal (⌘K), no una funcionalidad secundaria. Toda decisión de UX debe priorizar la interacción con IA.

2. **Español nativo.** La UI, los mensajes de error y la documentación de producto están en español. El código y los comentarios técnicos en inglés. Nunca mezclar.

3. **Componentes con shadcn + marca propia.** Los componentes base (botones, inputs, selects, etc.) usan shadcn/ui personalizados con los tokens de DESIGN.md (Primary 600, Plus Jakarta Sans, escala Worklyst). No se traen otras librerías de UI (MUI, Ant Design) sin aprobación.

4. **Backend real, sin mocks.** El frontend consume directamente el backend real via REST. No se usan adaptadores mock ni datos ficticios para desarrollo; si el backend no tiene un endpoint, se documenta como encargo y el frontend espera. Razón: evitar código que simula y nunca prueba la integración real.

5. **Seguridad por defecto.** JWT en memoria o sessionStorage (nunca localStorage persistente salvo token de sesión). Validación Zod en todos los bordes (API responses, forms). Cero datos sensibles en cachés del cliente.

## Arquitectura Innegociable

1. **Stack fijo:** TanStack Start + React 19 + Tailwind v4 + TypeScript estricto + pnpm. No se agregan dependencias sin aprobación. Razón: simplicidad, coherencia con el equipo.

2. **No tocar el backend.** El frontend consume el contrato existente (`apps/backend`). Si falta un endpoint, se documenta como encargo, no se implementa en backend. Razón: separación de responsabilidades, el backend tiene su propio ciclo de vida.

3. **Servicios como capa de abstracción:** `src/lib/<modulo>/<modulo>-api.ts` define el servicio contra el backend real. Los componentes consumen hooks que usan estos servicios. Razón: testabilidad, reutilización y separación de concerns sin simular datos.

4. **Estado del servidor vía cliente de datos.** TanStack Query o similar para fetching, caché e invalidación. No se usa useState para datos del servidor. Razón: evitar sincronización manual, stale data y bugs de concurrencia.

5. **Lógica fuera de la UI.** Hooks y servicios puros contienen la lógica de negocio; los componentes solo renderizan. Razón: testabilidad, reutilización, separación de concerns.

6. **Alias de import obligatorio.** Todos los imports internos usan `#/*` (mapeado a `./src/*`). Nunca rutas relativas `../../../`. Razón: legibilidad, refactorización segura.

## Proceso Innegociable

1. **Spec cuando el desarrollador lo decida.** El desarrollador decide cuándo conviene escribir spec ligera vs implementar directamente. No todo cambio requiere spec. Razón: flexibilidad, velocidad en cambios pequeños, spec solo para lo que vale la pena documentar.

2. **Tests obligatorios.** 1 test mínimo por componente público y función pura de lógica. Sin tests no se da una tarea por hecha. Razón: prevenir regressions, documentar comportamiento esperado.

3. **Validación en bordes.** Zod schemas para API responses y forms. Nunca confiar en datos externos sin validar. Razón: type safety, evitar bugs en runtime.

4. **DESIGN.md es ley.** Paleta, tokens, fuentes y espaciado siguen DESIGN.md. Si falta un token, se agrega al sistema de diseño, no se hardcodea en componentes. Razón: coherencia visual, mantenimiento.

## Ejemplos de Violaciones

- ❌ `useState` para datos del servidor → ✅ TanStack Query porque evita sincronización manual y stale data.
- ❌ `import Button from '../../../components/Button'` → ✅ `import Button from '#/components/Button'` porque es legible y seguro ante refactorización.
- ❌ `const data = await fetch('/api/users')` sin validación → ✅ `const data = UserSchema.parse(await fetch('/api/users').then(r => r.json()))` porque confía en el contrato.
- ❌ `localStorage.setItem('user', JSON.stringify(user))` → ✅ `sessionStorage.setItem('token', jwt)` porque protege datos sensibles.
- ❌ Importar MUI o Ant Design sin aprobación → ✅ Usar shadcn/ui personalizado con tokens de DESIGN.md porque Worklyst tiene identidad visual propia y componentes de calidad.
