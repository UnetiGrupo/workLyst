// Tests del modo básico (HU-05, spec 002): degradación sin cuota y ante fallo
// total de proveedores.
// El backend no tiene runner de tests configurado (sin vitest/jest), así que este
// archivo es ejecutable directamente con ts-node:
//   pnpm --filter @worklyst/backend exec ts-node -r tsconfig-paths/register src/services/agent/__tests__/BasicMode.test.ts
//
// Corre contra una base SQLite temporal (aísla los tests de la BD de desarrollo):
// las variables de entorno se fijan ANTES de requerir cualquier módulo que toque
// la BD, porque el driver se elige al cargar src/config/db.ts.

import path from 'path';
import os from 'os';

process.env.DB_TYPE = 'sqlite';
process.env.DB_FILENAME = path.join(
  os.tmpdir(),
  `worklyst-agent-basic-test-${process.pid}-${Date.now()}.sqlite`
);

type BasicModeModule = typeof import('../basicMode');
type AgentServiceModule = typeof import('../AgentService');
type QuotaGuardModule = typeof import('../quota/QuotaGuard');
type ModelRouterModule = typeof import('../providers/ModelRouter');
type DbModule = typeof import('../../../config/db');
import type { LLMProvider, Message, ToolDefinition, ChatOptions, LLMResponse } from '../providers/types';
import type { ToolExecutor } from '../tools/ToolExecutor';

// Requires diferidos: el módulo de BD debe cargarse DESPUÉS de fijar las variables.
const { generateBasicReply, BASIC_UNAVAILABLE, BASIC_WRITE_BLOCKED } = require('../basicMode') as BasicModeModule;
const { AgentService } = require('../AgentService') as AgentServiceModule;
const { QuotaGuard } = require('../quota/QuotaGuard') as QuotaGuardModule;
const { ModelRouter } = require('../providers/ModelRouter') as ModelRouterModule;
const db = require('../../../config/db').default as DbModule['default'];
const { ejecutar, obtener } = require('../../../config/db') as DbModule;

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

const USER = '11111111-1111-4111-8111-111111111111';

// Crea las tablas necesarias con la misma DDL que inicializarTablas.
async function crearTablasTest(): Promise<void> {
  await ejecutar(`
    CREATE TABLE IF NOT EXISTS users (
        id VARCHAR(36) PRIMARY KEY,
        name VARCHAR(255) NOT NULL,
        email VARCHAR(255) UNIQUE NOT NULL,
        password VARCHAR(255) NOT NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )
  `);
  await ejecutar(`
    CREATE TABLE IF NOT EXISTS agent_sessions (
        id VARCHAR(36) PRIMARY KEY,
        user_id VARCHAR(36) NOT NULL,
        summary TEXT,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    )
  `);
  await ejecutar(`
    CREATE TABLE IF NOT EXISTS agent_messages (
        id VARCHAR(36) PRIMARY KEY,
        session_id VARCHAR(36) NOT NULL,
        role VARCHAR(20) NOT NULL CHECK(role IN ('user','assistant','tool','system')),
        content TEXT,
        tool_calls TEXT,
        tool_call_id VARCHAR(100),
        name VARCHAR(100),
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (session_id) REFERENCES agent_sessions(id) ON DELETE CASCADE
    )
  `);
  await ejecutar(`
    CREATE TABLE IF NOT EXISTS agent_usage (
        id VARCHAR(36) PRIMARY KEY,
        user_id VARCHAR(36) NOT NULL,
        day DATE NOT NULL,
        calls INTEGER DEFAULT 0,
        tokens_in INTEGER DEFAULT 0,
        tokens_out INTEGER DEFAULT 0,
        UNIQUE(user_id, day)
    )
  `);
}

// ToolExecutor falso: devuelve datos reales simulados y cuenta las llamadas.
interface StubExecutor {
  calls: Array<{ name: string; args: Record<string, unknown> }>;
  execute: ToolExecutor['execute'];
}

function buildStubExecutor(data: {
  projects?: any[];
  tasks?: any[];
}): StubExecutor {
  const calls: StubExecutor['calls'] = [];
  return {
    calls,
    execute: async (name: string, args: Record<string, unknown>, _userId: string) => {
      calls.push({ name, args });
      if (name === 'list_projects') return data.projects ?? [];
      if (name === 'list_tasks') return data.tasks ?? [];
      return { success: true };
    },
  };
}

// Provider que SIEMPRE falla: simula el agotamiento de todos los proveedores.
class FailingProvider implements LLMProvider {
  name = 'failing';
  async chat(
    _messages: Message[],
    _tools?: ToolDefinition[],
    _options?: ChatOptions
  ): Promise<LLMResponse> {
    throw new Error('El proveedor está caído');
  }
}

function buildFailingRouter(): InstanceType<typeof ModelRouter> {
  return new ModelRouter({
    providers: { failing: new FailingProvider() },
    primary: 'failing',
    fallbacks: [],
    requestTimeoutMs: 500,
  });
}

// Cuenta las llamadas consumidas (SUM de calls) en agent_usage para un usuario.
// NOTA: el flujo de reserva atómica (checkAndReserve + refundCall) deja una fila
// con calls = 0 cuando el LLM no consume (fast-path / fallo de providers); esa
// fila fantasma es comportamiento por diseño de QuotaGuard (ver QuotaGuard.test),
// así que el consumo real se mide con SUM(calls), no con COUNT(*).
async function usageCount(userId: string): Promise<number> {
  const row = (await obtener(
    `SELECT COALESCE(SUM(calls), 0) AS total FROM agent_usage WHERE user_id = $1`,
    [userId]
  )) as { total: unknown };
  return Number(row.total);
}

async function main(): Promise<void> {
  console.log('\nModo básico (HU-05)');

  await db.conectar();
  await crearTablasTest();

  await test('"qué proyectos tengo" responde con datos reales de la BD', async () => {
    const executor = buildStubExecutor({
      projects: [
        { id: 'p1', name: 'Proyecto Alpha', status: 'active' },
        { id: 'p2', name: 'Proyecto Beta', status: 'active' },
      ],
    });
    const reply = await generateBasicReply(USER, 'qué proyectos tengo', {
      toolExecutor: executor,
    });
    assert(reply.includes('Proyecto Alpha'), `la respuesta debía incluir "Proyecto Alpha": ${reply}`);
    assert(reply.includes('Proyecto Beta'), `la respuesta debía incluir "Proyecto Beta": ${reply}`);
  });

  await test('"crea un proyecto X" NO crea nada: mensaje de degradación sin ejecutar tools', async () => {
    const executor = buildStubExecutor({ projects: [] });
    const reply = await generateBasicReply(USER, 'crea un proyecto llamado X', {
      toolExecutor: executor,
    });
    assert(reply === BASIC_WRITE_BLOCKED, `respuesta inesperada: ${reply}`);
    assert(executor.calls.length === 0, `no debía ejecutarse ninguna tool; se ejecutaron ${executor.calls.length}`);
  });

  await test('"qué tareas tengo" (fallo total de providers) responde con datos reales', async () => {
    // Este es el camino que ejecuta AgentService cuando el LLM falla por completo:
    // generateBasicReply reutiliza el fast-path (ToolExecutor + plantilla).
    const executor = buildStubExecutor({
      tasks: [
        { id: 't1', title: 'Tarea 1', project_name: 'Proyecto Alpha' },
        { id: 't2', title: 'Tarea 2', project_name: null },
      ],
    });
    const reply = await generateBasicReply(USER, 'qué tareas tengo', { toolExecutor: executor });
    assert(reply.includes('Tarea 1'), `la respuesta debía incluir "Tarea 1": ${reply}`);
    assert(reply.includes('Proyecto Alpha'), `la respuesta debía incluir el proyecto: ${reply}`);
  });

  await test('mensaje desconocido en modo básico: mensaje de indisponibilidad genérico', async () => {
    const executor = buildStubExecutor({});
    const reply = await generateBasicReply(USER, 'cuéntame un chiste', { toolExecutor: executor });
    assert(reply === BASIC_UNAVAILABLE, `respuesta inesperada: ${reply}`);
  });

  await test('AgentService: si todos los providers fallan, responde con provider fallback-db y mode basic (nunca lanza)', async () => {
    const service = new AgentService({
      router: buildFailingRouter(),
      toolExecutor: buildStubExecutor({}) as unknown as ToolExecutor,
    });
    const result = await service.processMessage(USER, 'cuéntame algo interesante');
    assert(result.provider === 'fallback-db', `provider esperaba 'fallback-db', llegó ${result.provider}`);
    assert(result.mode === 'basic', `mode esperaba 'basic', llegó ${result.mode}`);
    assert(result.reply === BASIC_UNAVAILABLE, `reply inesperado: ${result.reply}`);
    assert(Array.isArray(result.toolCallsUsed) && result.toolCallsUsed.length === 0, 'toolCallsUsed debía estar vacío');
    assert(typeof result.sessionId === 'string' && result.sessionId.length > 0, 'falta sessionId');

    // El modo básico NO consume cuota
    assert((await usageCount(USER)) === 0, 'el modo básico no debía registrar llamadas en agent_usage');
  });

  await test('AgentService: con cuota agotada, "qué proyectos tengo" sigue devolviendo datos reales', async () => {
    const guard = new QuotaGuard({ userLimit: 0 }); // agotado desde la primera llamada
    const service = new AgentService({
      router: buildFailingRouter(),
      toolExecutor: buildStubExecutor({
        projects: [{ id: 'p1', name: 'Proyecto Alpha', status: 'active' }],
      }) as unknown as ToolExecutor,
      quotaGuard: guard,
    });
    const result = await service.processMessage(USER, 'qué proyectos tengo');
    assert(result.reply.includes('Proyecto Alpha'), `datos reales esperados: ${result.reply}`);
    // El fast-path no consume cuota ni registra llamadas
    assert((await usageCount(USER)) === 0, 'el fast-path no debía registrar llamadas en agent_usage');
  });

  await test('AgentService: con cuota agotada y mensaje no-fast-path, responde modo básico sin registrar consumo', async () => {
    const guard = new QuotaGuard({ userLimit: 0 });
    const service = new AgentService({
      router: buildFailingRouter(),
      toolExecutor: buildStubExecutor({}) as unknown as ToolExecutor,
      quotaGuard: guard,
    });
    const result = await service.processMessage(USER, 'explícame cómo funciona el proyecto');
    assert(result.provider === 'fallback-db', `provider esperaba 'fallback-db', llegó ${result.provider}`);
    assert(result.mode === 'basic', `mode esperaba 'basic', llegó ${result.mode}`);
    assert((await usageCount(USER)) === 0, 'el modo básico no debía registrar llamadas en agent_usage');
  });

  console.log(`\n${passed} tests OK, ${failures.length} fallos`);
  if (failures.length > 0) {
    console.error('FALLOS:\n' + failures.map((f) => `  - ${f}`).join('\n'));
    process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error('Error fatal en los tests del modo básico:', error);
  process.exitCode = 1;
});
