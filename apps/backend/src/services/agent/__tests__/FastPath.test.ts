// Tests del fast-path sin LLM, de create_task con nombres y del ToolCache
// (HU-04, spec 002). El backend no tiene runner de tests configurado (sin
// vitest/jest), así que este archivo es ejecutable directamente con ts-node:
//   pnpm --filter @worklyst/backend exec ts-node -r tsconfig-paths/register src/services/agent/__tests__/FastPath.test.ts
//
// Corre contra una base SQLite temporal (aísla los tests de la BD de desarrollo):
// las variables de entorno se fijan ANTES de requerir cualquier módulo que toque
// la BD, porque el driver se elige al cargar src/config/db.ts.

import path from 'path';
import os from 'os';
import fs from 'fs';

process.env.DB_TYPE = 'sqlite';
process.env.DB_FILENAME = path.join(
  os.tmpdir(),
  `worklyst-agent-fastpath-test-${process.pid}-${Date.now()}.sqlite`
);
// Evita el LLM de mejora de descripciones dentro de create_project (no es objeto
// de estos tests); se lee al cargar AgentService, así que va antes del require.
process.env.AGENT_AUTO_IMPROVE = 'false';

// Aliases de módulos (solo tipos, se borran en compilación)
type FastPathModule = typeof import('../fastPath');
type AgentServiceModule = typeof import('../AgentService');
type ToolExecutorModule = typeof import('../tools/ToolExecutor');
type ToolCacheModule = typeof import('../tools/ToolCache');
type ModelRouterModule = typeof import('../providers/ModelRouter');
type MockProviderModule = typeof import('../providers/MockProvider');
type DbModule = typeof import('../../../config/db');
import type { FastPathResult } from '../fastPath';
import type { MockBehavior } from '../providers/MockProvider';
import type { LLMProvider } from '../providers/types';
import type { AgentLogger } from '../logging/AgentLogger';

// Requires diferidos: el módulo de BD debe cargarse DESPUÉS de fijar las variables.
const { tryFastPath } = require('../fastPath') as FastPathModule;
const { AgentService } = require('../AgentService') as AgentServiceModule;
const { ToolExecutor } = require('../tools/ToolExecutor') as ToolExecutorModule;
const { ToolCache } = require('../tools/ToolCache') as ToolCacheModule;
const { ModelRouter } = require('../providers/ModelRouter') as ModelRouterModule;
const { MockProvider } = require('../providers/MockProvider') as MockProviderModule;
const db = require('../../../config/db').default as DbModule['default'];
const { ejecutar: dbEjecutar, consulta: dbConsulta } = require('../../../config/db') as DbModule;
const { obtenerProyectosUsuario } = require('../../../models/projectModel') as typeof import('../../../models/projectModel');

// Crea en SQLite las tablas necesarias con la misma DDL que inicializarTablas
// (adaptada: SERIAL -> AUTOINCREMENT, sin pasos exclusivos de PostgreSQL).
async function crearTablasTest(): Promise<void> {
  await dbEjecutar(`
    CREATE TABLE IF NOT EXISTS users (
        id VARCHAR(36) PRIMARY KEY,
        name VARCHAR(255) NOT NULL,
        email VARCHAR(255) UNIQUE NOT NULL,
        password VARCHAR(255) NOT NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )
  `);
  await dbEjecutar(`
    CREATE TABLE IF NOT EXISTS roles (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name VARCHAR(50) NOT NULL UNIQUE
    )
  `);
  await dbEjecutar(`
    CREATE TABLE IF NOT EXISTS projects (
        id VARCHAR(36) PRIMARY KEY,
        name VARCHAR(255) NOT NULL,
        description TEXT,
        owner_id VARCHAR(36) NOT NULL,
        status VARCHAR(20) DEFAULT 'active',
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )
  `);
  await dbEjecutar(`
    CREATE TABLE IF NOT EXISTS project_members (
        project_id VARCHAR(36) NOT NULL,
        user_id VARCHAR(36) NOT NULL,
        role_id INTEGER NOT NULL DEFAULT 2,
        joined_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY (project_id, user_id)
    )
  `);
  await dbEjecutar(`
    CREATE TABLE IF NOT EXISTS task_statuses (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name VARCHAR(50) NOT NULL UNIQUE,
        key VARCHAR(50) NOT NULL UNIQUE,
        color VARCHAR(7) DEFAULT '#808080',
        is_system BOOLEAN DEFAULT FALSE
    )
  `);
  await dbEjecutar(`
    CREATE TABLE IF NOT EXISTS tasks (
        id VARCHAR(36) PRIMARY KEY,
        project_id VARCHAR(36) NOT NULL,
        assigned_to VARCHAR(36),
        title VARCHAR(255) NOT NULL,
        description TEXT,
        status_id INTEGER REFERENCES task_statuses(id),
        due_date TIMESTAMP,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )
  `);
  await dbEjecutar(`
    CREATE TABLE IF NOT EXISTS agent_sessions (
        id VARCHAR(36) PRIMARY KEY,
        user_id VARCHAR(36) NOT NULL,
        summary TEXT,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    )
  `);
  await dbEjecutar(`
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

  // Seed de roles y estatus (equivalente al de inicializarTablas, sin ON CONFLICT)
  await dbEjecutar(`INSERT INTO roles (name) VALUES ('owner')`);
  await dbEjecutar(`INSERT INTO roles (name) VALUES ('member')`);
  await dbEjecutar(`INSERT INTO task_statuses (name, key, color, is_system) VALUES ('Pendiente', 'pending', '#ffc107', 1)`);
  await dbEjecutar(`INSERT INTO task_statuses (name, key, color, is_system) VALUES ('En Progreso', 'in_progress', '#17a2b8', 0)`);
  await dbEjecutar(`INSERT INTO task_statuses (name, key, color, is_system) VALUES ('Completada', 'completed', '#28a745', 1)`);
  await dbEjecutar(`INSERT INTO task_statuses (name, key, color, is_system) VALUES ('Vencida', 'overdue', '#dc3545', 1)`);
}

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

// IDs fijos de los fixtures
const USER_A = '11111111-1111-4111-8111-111111111111'; // dueña de los proyectos
const USER_B = '22222222-2222-4222-8222-222222222222'; // "Juan"
const USER_C = '33333333-3333-4333-8333-333333333333'; // "Juana Gomez"
const TIENDA_ID = 'aaaaaaaa-1111-4111-8111-000000000001';
const BLOG_ID = 'aaaaaaaa-1111-4111-8111-000000000002';
const REP1_ID = 'aaaaaaaa-1111-4111-8111-000000000003';
const REP2_ID = 'aaaaaaaa-1111-4111-8111-000000000004';

async function seedDatos(): Promise<void> {
  await dbEjecutar(`INSERT INTO users (id, name, email, password) VALUES ($1, $2, $3, $4)`, [USER_A, 'Ana', 'ana@test.local', 'x']);
  await dbEjecutar(`INSERT INTO users (id, name, email, password) VALUES ($1, $2, $3, $4)`, [USER_B, 'Juan', 'juan@test.local', 'x']);
  await dbEjecutar(`INSERT INTO users (id, name, email, password) VALUES ($1, $2, $3, $4)`, [USER_C, 'Juana Gomez', 'juana@test.local', 'x']);

  const proyectos: Array<[string, string]> = [
    [TIENDA_ID, 'Tienda'],
    [BLOG_ID, 'Blog'],
    [REP1_ID, 'Reportes'],
    [REP2_ID, 'Reportes'], // nombre duplicado a propósito (caso ambiguo)
  ];
  for (const [id, name] of proyectos) {
    await dbEjecutar(`INSERT INTO projects (id, name, description, owner_id) VALUES ($1, $2, $3, $4)`, [id, name, 'desc', USER_A]);
    await dbEjecutar(`INSERT INTO project_members (project_id, user_id, role_id) VALUES ($1, $2, $3)`, [id, USER_A, 1]);
  }

  // Tareas: una pendiente en Tienda, una pendiente y una completada en Blog
  await dbEjecutar(`INSERT INTO tasks (id, project_id, assigned_to, title, status_id) VALUES ($1, $2, $3, $4, $5)`, ['t-1', TIENDA_ID, USER_B, 'Comprar inventario', 1]);
  await dbEjecutar(`INSERT INTO tasks (id, project_id, assigned_to, title, status_id) VALUES ($1, $2, $3, $4, $5)`, ['t-2', BLOG_ID, USER_B, 'Diseñar logo', 1]);
  await dbEjecutar(`INSERT INTO tasks (id, project_id, assigned_to, title, status_id) VALUES ($1, $2, $3, $4, $5)`, ['t-3', BLOG_ID, null, 'Publicar post', 3]);
}

// Router de pruebas con un único provider mock (sin red ni cuota).
function buildRouter(provider: LLMProvider): any {
  return new ModelRouter({
    providers: { mock: provider },
    primary: 'mock',
    fallbacks: [],
    requestTimeoutMs: 500,
  });
}

// Logger silencioso para no ensuciar logs/agent.jsonl en los tests.
function noopLogger(): AgentLogger {
  return { log: (): void => {} } as unknown as AgentLogger;
}

async function main(): Promise<void> {
  console.log('\nFast-path, create_task con nombres y ToolCache (HU-04)');

  await db.conectar();
  await crearTablasTest();
  await seedDatos();

  // Executor real (comparte BD de test). Su ToolCache se usa en varios tests.
  const executor = new ToolExecutor();

  await test('tryFastPath: "qué proyectos tengo" responde sin LLM con datos reales', async () => {
    const result = await tryFastPath(USER_A, '¿Qué proyectos tengo?', { toolExecutor: executor });
    assert(result !== null, 'debía detectar fast-path');
    const fast = result as FastPathResult;
    assert(fast.toolCallsUsed.includes('list_projects'), 'debía ejecutar list_projects');
    assert(fast.reply.includes('Tienda'), `reply sin Tienda: ${fast.reply}`);
    assert(fast.reply.includes('Blog'), `reply sin Blog: ${fast.reply}`);
  });

  await test('tryFastPath: "mis tareas pendientes" responde con la plantilla y filtro', async () => {
    const result = await tryFastPath(USER_A, 'mis tareas pendientes', { toolExecutor: executor });
    assert(result !== null, 'debía detectar fast-path');
    const fast = result as FastPathResult;
    assert(fast.toolCallsUsed.includes('list_tasks'), 'debía ejecutar list_tasks');
    assert(fast.reply.includes('Comprar inventario'), `reply sin tarea pendiente: ${fast.reply}`);
    assert(fast.reply.includes('Diseñar logo'), `reply sin tarea pendiente de Blog: ${fast.reply}`);
    assert(!fast.reply.includes('Publicar post'), `no debía incluir la completada: ${fast.reply}`);
  });

  await test('tryFastPath: "tareas del proyecto Tienda" resuelve el proyecto por nombre', async () => {
    const result = await tryFastPath(USER_A, 'tareas del proyecto Tienda', { toolExecutor: executor });
    assert(result !== null, 'debía detectar fast-path');
    const fast = result as FastPathResult;
    assert(fast.reply.includes('Comprar inventario'), `reply sin tarea de Tienda: ${fast.reply}`);
    assert(fast.reply.includes('Tienda'), `reply sin el proyecto: ${fast.reply}`);
    assert(!fast.reply.includes('Diseñar logo'), `no debía incluir tareas de otros proyectos: ${fast.reply}`);
  });

  await test('tryFastPath: "tareas del proyecto Inexistente" devuelve null (va al LLM)', async () => {
    const result = await tryFastPath(USER_A, 'tareas del proyecto Inexistente', { toolExecutor: executor });
    assert(result === null, 'con 0 candidatos debía devolver null');
  });

  await test('tryFastPath: mensajes con verbo de acción van al LLM (null)', async () => {
    for (const message of [
      'crea un proyecto llamado Tienda 2',
      'mejora la descripción del proyecto Tienda',
      'actualiza el proyecto Blog',
      'asigna la tarea a Juan',
      'agrega a Juana al proyecto Blog',
    ]) {
      const result = await tryFastPath(USER_A, message, { toolExecutor: executor });
      assert(result === null, `"${message}" debía devolver null`);
    }
  });

  await test('AgentService: "qué proyectos tengo" ejecuta 0 llamadas al LLM', async () => {
    const provider = new MockProvider({ type: 'text', content: 'no debí llamarme' });
    const service = new AgentService({
      router: buildRouter(provider),
      toolExecutor: executor,
      logger: noopLogger(),
    });

    const result = await service.processMessage(USER_A, '¿Qué proyectos tengo?');
    assert(provider.attempts === 0, `esperaba 0 llamadas al LLM, llegaron ${provider.attempts}`);
    assert(result.provider === 'fastpath', `provider incorrecto: ${result.provider}`);
    assert(result.reply.includes('Tienda'), `reply sin datos reales: ${result.reply}`);
  });

  await test('AgentService stream: fast-path emite meta/token/done con provider fastpath', async () => {
    const provider = new MockProvider({ type: 'text', content: 'no debí llamarme' });
    const service = new AgentService({
      router: buildRouter(provider),
      toolExecutor: executor,
      logger: noopLogger(),
    });

    const events: any[] = [];
    for await (const event of service.streamProcessMessage(USER_A, 'mis proyectos')) {
      events.push(event);
    }
    const types = events.map((e) => e.type);
    assert(types[0] === 'meta' && types[types.length - 1] === 'done', `orden incorrecto: ${types.join(',')}`);
    assert(events[0].provider === 'fastpath', `meta.provider incorrecto: ${events[0].provider}`);
    assert(events[types.length - 1].reply.includes('Tienda'), 'done.reply sin datos reales');
    assert(provider.attempts === 0, `esperaba 0 llamadas al LLM, llegaron ${provider.attempts}`);
  });

  await test('AgentService: "crea un proyecto" va al LLM (no es fast-path)', async () => {
    const script: MockBehavior[] = [
      { type: 'toolCall', name: 'create_project', args: { name: 'ProyectoNuevo', description: 'desc suficientemente larga para no mejorar' } },
      { type: 'text', content: 'Proyecto creado.' },
    ];
    const provider = new MockProvider((attempt) => script[attempt - 1]);
    const service = new AgentService({
      router: buildRouter(provider),
      toolExecutor: executor,
      logger: noopLogger(),
    });

    const result = await service.processMessage(USER_A, 'crea un proyecto llamado ProyectoNuevo');
    assert(provider.attempts >= 1, 'debía haber al menos 1 llamada al LLM');
    assert(result.provider === 'mock', `provider incorrecto: ${result.provider}`);
    assert(result.reply === 'Proyecto creado.', `reply incorrecto: ${result.reply}`);

    const rows = (await dbConsulta(`SELECT id, name FROM projects WHERE name = 'ProyectoNuevo'`)) as any[];
    assert(rows.length === 1, 'el proyecto no se creó en la BD');
  });

  await test('AgentService: "crea una tarea en Tienda para Juan" con nombres se resuelve en ≤2 iteraciones', async () => {
    const script: MockBehavior[] = [
      {
        type: 'toolCall',
        name: 'create_task',
        args: { projectName: 'Tienda', assigneeName: 'Juan', title: 'Reponer stock' },
      },
      { type: 'text', content: 'Tarea creada en Tienda y asignada a Juan.' },
    ];
    const provider = new MockProvider((attempt) => script[attempt - 1]);
    const service = new AgentService({
      router: buildRouter(provider),
      toolExecutor: executor,
      logger: noopLogger(),
    });

    const result = await service.processMessage(USER_A, 'crea una tarea en el proyecto Tienda para Juan');
    assert(provider.attempts <= 2, `esperaba ≤2 iteraciones, llegaron ${provider.attempts}`);
    assert(result.toolCallsUsed.includes('create_task'), 'toolCallsUsed sin create_task');
    assert(!result.toolCallsUsed.includes('resolve_user_name'), 'no debía necesitar resolve_user_name (nombres resueltos en servidor)');

    const rows = (await dbConsulta(
      `SELECT t.*, p.name as project_name FROM tasks t JOIN projects p ON t.project_id = p.id WHERE t.title = 'Reponer stock'`
    )) as any[];
    assert(rows.length === 1, 'la tarea no se creó en la BD');
    assert(rows[0].project_id === TIENDA_ID, `proyecto incorrecto: ${rows[0].project_id}`);
    assert(rows[0].assigned_to === USER_B, `asignado incorrecto: ${rows[0].assigned_to}`);
  });

  await test('ToolExecutor: create_task con 0 o varios proyectos del mismo nombre devuelve error/candidatos', async () => {
    const noExist = (await executor.execute('create_task', { projectName: 'NoExiste', title: 'X' }, USER_A)) as any;
    assert(noExist.error === 'project_not_found', `error incorrecto: ${JSON.stringify(noExist)}`);
    assert(Array.isArray(noExist.availableProjects) && noExist.availableProjects.length > 0, 'debía listar proyectos disponibles');

    const ambiguous = (await executor.execute('create_task', { projectName: 'Reportes', title: 'X' }, USER_A)) as any;
    assert(ambiguous.error === 'ambiguous_project_name', `error incorrecto: ${JSON.stringify(ambiguous)}`);
    assert(ambiguous.candidates.length === 2, `esperaba 2 candidatos: ${JSON.stringify(ambiguous)}`);
  });

  await test('ToolCache: dos getProjects seguidas hacen 1 sola carga; invalidate fuerza nueva carga', async () => {
    let loadCount = 0;
    const cache = new ToolCache({
      loadProjects: async (userId) => {
        loadCount += 1;
        return await obtenerProyectosUsuario(userId);
      },
      loadUsers: async () => {
        loadCount += 1;
        return [];
      },
    });

    await cache.getProjects(USER_A);
    await cache.getProjects(USER_A);
    assert(loadCount === 1, `esperaba 1 carga, hubo ${loadCount}`);

    cache.invalidate(USER_A);
    await cache.getProjects(USER_A);
    assert(loadCount === 2, `tras invalidate esperaba 2 cargas, hubo ${loadCount}`);
  });

  await test('ToolCache: getUsers cachea por query y se invalida por usuario', async () => {
    let loadCount = 0;
    const cache = new ToolCache({
      loadProjects: async () => [],
      loadUsers: async () => {
        loadCount += 1;
        return [];
      },
    });

    await cache.getUsers('juan', USER_A);
    await cache.getUsers('Juan', USER_A); // misma query normalizada → caché
    assert(loadCount === 1, `esperaba 1 carga, hubo ${loadCount}`);

    await cache.getUsers('juana', USER_A);
    assert(loadCount === 2, `query distinta debía cargar: ${loadCount}`);

    cache.invalidate(USER_A);
    await cache.getUsers('juan', USER_A);
    assert(loadCount === 3, `tras invalidate debía recargar: ${loadCount}`);
  });

  await test('Integración: tras create_project, la siguiente list_projects re-consulta la BD (invalidación)', async () => {
    let loadCount = 0;
    const cachedExecutor = new ToolExecutor(
      new ToolCache({
        loadProjects: async (userId) => {
          loadCount += 1;
          return await obtenerProyectosUsuario(userId);
        },
      })
    );

    const script: MockBehavior[] = [
      { type: 'toolCall', name: 'create_project', args: { name: 'Estudio', description: 'desc' } },
      { type: 'text', content: 'Proyecto Estudio creado.' },
    ];
    const provider = new MockProvider((attempt) => script[attempt - 1]);
    const service = new AgentService({
      router: buildRouter(provider),
      toolExecutor: cachedExecutor,
      logger: noopLogger(),
    });

    // 1ª consulta: llena el caché (1 carga)
    const before = await service.processMessage(USER_A, 'mis proyectos');
    assert(loadCount === 1, `esperaba 1 carga, hubo ${loadCount}`);
    assert(!before.reply.includes('Estudio'), 'Estudio no debía existir aún');

    // create_project: el chequeo de duplicados usa el caché (sin carga extra) y
    // al crear invalida el caché.
    await service.processMessage(USER_A, 'crea un proyecto llamado Estudio');
    assert(loadCount === 1, `el chequeo de duplicados debía usar el caché: ${loadCount}`);

    // 2ª consulta: el caché está invalidado → carga nueva con el proyecto creado
    const after = await service.processMessage(USER_A, 'mis proyectos');
    assert(loadCount === 2, `tras create_project debía recargar: ${loadCount}`);
    assert(after.reply.includes('Estudio'), `reply sin el proyecto nuevo: ${after.reply}`);
  });

  console.log(`\nResultados: ${passed} ok, ${failures.length} fallidos`);
  if (failures.length > 0) {
    process.exitCode = 1;
  }
}

main()
  .catch((error) => {
    console.error('Error fatal ejecutando los tests:', error);
    process.exitCode = 1;
  })
  .finally(async () => {
    // Cierre y limpieza del archivo SQLite temporal
    try {
      await db.desconectar();
      if (process.env.DB_FILENAME && fs.existsSync(process.env.DB_FILENAME)) {
        fs.unlinkSync(process.env.DB_FILENAME);
      }
    } catch {
      // La limpieza es best-effort
    }
  });
