// Tests unitarios del ModelRouter (HU-01, spec 002).
// El backend no tiene runner de tests configurado (sin vitest/jest), así que este archivo
// es ejecutable directamente con ts-node:
//   pnpm --filter @worklyst/backend exec ts-node -r tsconfig-paths/register src/services/agent/__tests__/ModelRouter.test.ts
// Simula éxito, timeout, 429 y fallo total con MockProvider (sin red ni cuota).

import { ModelRouter, AllProvidersFailedError, NoProvidersAvailableError } from '../providers/ModelRouter';
import { MockProvider, MockBehavior } from '../providers/MockProvider';

let passed = 0;
const failures: string[] = [];

function assert(condition: boolean, message: string): void {
  if (!condition) throw new Error(message);
}

async function test(name: string, fn: () => Promise<void>): Promise<void> {
  try {
    await fn();
    passed += 1;
    console.log(`  ✓ ${name}`);
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    failures.push(`${name}: ${detail}`);
    console.error(`  ✗ ${name}: ${detail}`);
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// Router con providers inyectados y timeouts cortos para que los tests sean rápidos.
function buildRouter(
  providers: Record<string, MockProvider>,
  options?: { requestTimeoutMs?: number; primary?: string; fallbacks?: string[] }
): ModelRouter {
  return new ModelRouter({
    providers,
    primary: options?.primary ?? 'primary',
    fallbacks: options?.fallbacks ?? ['fallback'],
    requestTimeoutMs: options?.requestTimeoutMs ?? 80,
    cooldownMs: 60000,
  });
}

async function main(): Promise<void> {
  // Keep-alive del proceso durante la suite: los timers de timeout del router
  // hacen unref() y el mock de tipo 'timeout' solo despierta con el abort del
  // signal; sin un handle activo el event loop queda vacío y Node cierra el
  // proceso en silencio a mitad de la suite (solo correría el primer test).
  const keepAlive = setInterval(() => {}, 1 << 30);

  try {
    await runTests();
  } finally {
    clearInterval(keepAlive);
  }
}

async function runTests(): Promise<void> {
  console.log('\nModelRouter (HU-01)');

  await test('éxito en el primario: no toca los fallbacks', async () => {
    const primary = new MockProvider({ type: 'text', content: 'ok primario' }, { name: 'primary' });
    const fallback = new MockProvider({ type: 'text', content: 'ok fallback' }, { name: 'fallback' });
    const router = buildRouter({ primary, fallback });

    const result = await router.chat([{ role: 'user', content: 'hola' }]);

    assert(result.provider.name === 'primary', `esperaba primario, llegó ${result.provider.name}`);
    assert(result.model === 'mock-model', `esperaba model mock-model, llegó ${result.model}`);
    assert(result.response.content === 'ok primario', 'contenido incorrecto');
    assert(fallback.attempts === 0, `el fallback no debió llamarse, llamadas: ${fallback.attempts}`);
  });

  await test('timeout del primario: pasa al fallback sin cooldown', async () => {
    // El primario solo falla por timeout en el primer intento; después responde.
    // Así la segunda llamada prueba que el timeout NO activó cooldown: si
    // estuviera en cooldown, el intento saltaría directo al fallback.
    const primary = new MockProvider(
      (attempt): MockBehavior =>
        attempt === 1 ? { type: 'timeout' } : { type: 'text', content: 'ok primario' },
      { name: 'primary' }
    );
    const fallback = new MockProvider({ type: 'text', content: 'ok fallback' }, { name: 'fallback' });
    const router = buildRouter({ primary, fallback }, { requestTimeoutMs: 60 });

    const result = await router.chat([{ role: 'user', content: 'hola' }]);

    assert(result.provider.name === 'fallback', `esperaba fallback, llegó ${result.provider.name}`);
    assert(primary.attempts === 1, 'el primario debió intentarse una vez');
    assert(fallback.attempts === 1, 'el fallback debió usarse');
    // El timeout no es 429/5xx: no debe haber cooldown activo para el primario.
    const again = await router.chat([{ role: 'user', content: 'otra' }]);
    assert(again.provider.name === 'primary', `el primario debió volver a usarse (sin cooldown por timeout); llegó ${again.provider.name}`);
    assert(primary.attempts === 2, `el primario debió reintentarse; intentos: ${primary.attempts}`);
  });

  await test('429 del primario: cooldown + fallback, y el primario se salta mientras dura', async () => {
    // Primera llamada: 429; después de eso, éxito.
    const primary = new MockProvider(
      (attempt): MockBehavior =>
        attempt === 1 ? { type: 'rateLimited', retryAfterSeconds: 0.3 } : { type: 'text', content: 'ok primario' },
      { name: 'primary' }
    );
    const fallback = new MockProvider({ type: 'text', content: 'ok fallback' }, { name: 'fallback' });
    const router = buildRouter({ primary, fallback });

    const first = await router.chat([{ role: 'user', content: 'hola' }]);
    assert(first.provider.name === 'fallback', `esperaba fallback, llegó ${first.provider.name}`);

    // Inmediatamente después, el primario sigue en cooldown: se vuelve a usar el fallback.
    const second = await router.chat([{ role: 'user', content: 'hola otra vez' }]);
    assert(second.provider.name === 'fallback', `cooldown no respetado, llegó ${second.provider.name}`);
    assert(primary.attempts === 1, `el primario no debió reintentarse, intentos: ${primary.attempts}`);
  });

  await test('cooldown expira y el primario vuelve a usarse', async () => {
    const primary = new MockProvider(
      (attempt): MockBehavior =>
        attempt === 1 ? { type: 'rateLimited', retryAfterSeconds: 0.3 } : { type: 'text', content: 'ok primario' },
      { name: 'primary' }
    );
    const fallback = new MockProvider({ type: 'text', content: 'ok fallback' }, { name: 'fallback' });
    const router = buildRouter({ primary, fallback });

    await router.chat([{ role: 'user', content: 'hola' }]);
    await sleep(400); // > Retry-After (300 ms)

    const third = await router.chat([{ role: 'user', content: 'hola 3' }]);
    assert(third.provider.name === 'primary', `esperaba primario tras expirar cooldown, llegó ${third.provider.name}`);
    assert(primary.attempts === 2, `intentos del primario: ${primary.attempts}`);
  });

  await test('todos los proveedores fallan: lanza AllProvidersFailedError (mensaje 503)', async () => {
    const primary = new MockProvider({ type: 'error', message: 'falló el primario' }, { name: 'primary' });
    const fallback = new MockProvider({ type: 'error', message: 'falló el fallback' }, { name: 'fallback' });
    const router = buildRouter({ primary, fallback });

    let thrown: unknown;
    try {
      await router.chat([{ role: 'user', content: 'hola' }]);
    } catch (error) {
      thrown = error;
    }
    assert(thrown instanceof AllProvidersFailedError, 'no lanzó AllProvidersFailedError');
    assert(
      thrown instanceof Error && thrown.message === 'Todos los proveedores de IA fallaron',
      `mensaje inesperado: ${thrown instanceof Error ? thrown.message : String(thrown)}`
    );
    // Tras fallar todos, el router reintenta el primario tras 5s: el primario
    // se intenta 2 veces (intento inicial + retry) y el fallback 1 vez.
    assert(primary.attempts === 2, `el primario debió intentarse 2 veces (intento + retry), intentos: ${primary.attempts}`);
    assert(fallback.attempts === 1, `el fallback debió intentarse una sola vez, intentos: ${fallback.attempts}`);
  });

  await test('sin proveedores registrados: lanza NoProvidersAvailableError (degradación a modo básico)', async () => {
    // AgentService distingue "no hay proveedores" de "todos fallaron" para
    // degradar a modo básico: el router debe lanzar el error específico.
    const router = new ModelRouter({
      providers: {},
      primary: 'primary',
      fallbacks: ['fallback'],
      requestTimeoutMs: 80,
    });

    let thrown: unknown;
    try {
      await router.chat([{ role: 'user', content: 'hola' }]);
    } catch (error) {
      thrown = error;
    }
    assert(thrown instanceof NoProvidersAvailableError, 'no lanzó NoProvidersAvailableError');
    assert(
      thrown instanceof Error && thrown.message === 'No hay proveedores de IA disponibles en este momento',
      `mensaje inesperado: ${thrown instanceof Error ? thrown.message : String(thrown)}`
    );
  });

  await test('identificadores desconocidos en la configuración se ignoran con warning', async () => {
    const primary = new MockProvider({ type: 'text', content: 'ok' }, { name: 'primary' });

    // Se capturan los warnings del ModelRouter para verificar el aviso por identificador desconocido.
    const warnings: string[] = [];
    const originalWarn = console.warn;
    console.warn = (...args: unknown[]): void => {
      warnings.push(args.map((arg) => String(arg)).join(' '));
    };

    let router: ModelRouter;
    try {
      router = new ModelRouter({
        providers: { primary },
        primary: 'primary',
        fallbacks: ['unknown_provider', ''],
        requestTimeoutMs: 80,
      });
    } finally {
      console.warn = originalWarn;
    }

    // "unknown_provider" no está registrado: solo debe intentarse el primario.
    assert(router.getProviderNames().includes('primary'), 'primario no registrado');
    assert(
      !router.getProviderNames().includes('unknown_provider'),
      'proveedor desconocido no debe listarse'
    );
    assert(
      warnings.some((warning) => warning.includes('unknown_provider')),
      `no se emitió warning para el identificador desconocido; warnings: ${JSON.stringify(warnings)}`
    );

    const result = await router.chat([{ role: 'user', content: 'hola' }]);
    assert(result.provider.name === 'primary', `esperaba primario, llegó ${result.provider.name}`);
  });

  await test('onUsage recibe el consumo de tokens cuando el proveedor lo informa', async () => {
    const primary = new MockProvider(
      { type: 'success', response: { content: 'ok', finishReason: 'stop', usage: { tokensIn: 10, tokensOut: 5 } } },
      { name: 'primary' }
    );
    const router = buildRouter({ primary });

    let usage: { tokensIn?: number; tokensOut?: number } | undefined;
    await router.chat([{ role: 'user', content: 'hola' }], undefined, undefined, (u) => {
      usage = u;
    });
    assert(usage?.tokensIn === 10 && usage?.tokensOut === 5, `usage incorrecto: ${JSON.stringify(usage)}`);
  });

  const total = passed + failures.length;
  console.log(`\nResultados: ${passed} de ${total} tests pasaron`);
  if (failures.length > 0) {
    console.error(`❌ Fallos (${failures.length}):\n${failures.map((f) => `  - ${f}`).join('\n')}`);
    process.exitCode = 1;
  } else {
    console.log(`✅ ${passed} de ${total} tests OK`);
  }
}

main().catch((error) => {
  console.error('Error fatal ejecutando los tests:', error);
  process.exitCode = 1;
});
