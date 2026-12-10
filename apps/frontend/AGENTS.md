# AGENTS.md — Worklyst Frontend

## Proyecto
Gestor de proyectos y tareas potenciado con IA, en español. Stack: TanStack Start + React 19 + Tailwind v4 + TypeScript + pnpm.

## Comandos
- Desarrollo: `pnpm dev` (puerto 3000)
- Tests: `pnpm test` (Vitest + jsdom + Testing Library)
- Nivel 1 (unidad): `pnpm vitest run tests/[archivo].test.ts`
- Nivel 2 (cierre de tarea): `pnpm test` + `pnpm check`
- Nivel 3 (cierre de entrega): `pnpm build` — solo si cambian rutas, SSR, dependencias o variables de entorno
- Nunca `pnpm build` para cambios de documentación, markdown o CSS

## Estilo y Convenciones
- Idioma: código en inglés, comentarios y UI en español
- Archivos: kebab-case (archivo) y PascalCase (componentes)
- Stack: TanStack Start, React 19, Tailwind v4, TypeScript estricto, Zod, Zustand
- Alias: `#/*` → `./src/*` (imports internos siempre con alias)
- Validación: Zod en bordes (API, forms); sin `any` implícito

## Reglas Innegociables
- `docs/constitution.md` manda sobre toda spec o tarea
- Contexto de producto: `DESIGN.md` (paleta, tokens, fuentes)
- Separación estricta: lógica en hooks/servicios puros, UI solo renderiza
- Tests obligatorios: 1 test mínimo por componente público y función pura de lógica
- Protección de datos: API solo habla REST con API Key + JWT; cero datos de usuario en localStorage salvo token de sesión
- No modificar el backend: el frontend consume el contrato existente

## Verifier — Criterios de aprobación

El subagente **verifier** solo debe **bloquear la aprobación** por uno de estos motivos:

1. **AC no cumplido:** un criterio de aceptación explícito en la spec no se satisface.
2. **Fallo mecánico:** `pnpm test`, `pnpm check` o `tsc` reportan errores.
3. **Violación de constitution.md:** el código contradice una regla innegociable.
4. **Tipo inseguro:** uso de `any` implícito o validación Zod ausente en un borde.

**NO bloquea la aprobación:**
- Preferencias de estilo que no violen lo anterior.
- Sugerencias de refactorización que no afectan correctness ni ACs.
- "Yo lo haría así" sin base en un AC o regla explícita.

Las sugerencias no bloqueantes van en `Nice-to-have` y **no impiden el approval**.
