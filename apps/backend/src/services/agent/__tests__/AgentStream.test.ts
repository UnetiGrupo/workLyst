// Tests del streaming SSE del agente (HU-03, spec 002).
// El backend no tiene runner de tests configurado (sin vitest/jest), así que este
// archivo es ejecutable directamente con ts-node:
//   pnpm --filter @worklyst/backend exec ts-node -r tsconfig-paths/register src/services/agent/__tests__/AgentStream.test.ts
//
// Levanta un servidor HTTP real con el router del agente (dependencias mock) y
// hace POST a /api/agent/chat/stream con fetch, verificando el formato SSE, el
// orden de eventos, la degradación a modo básico ante fallo total de providers
// (HU-05: sin contenido previo → SSE con mode 'basic'; con tokens parciales →
// evento error) y la persistencia del historial al final del stream.
//
// Corre contra una base SQLite temporal (aísla los tests de la BD de desarrollo):
// las variables de entorno se fijan ANTES de requerir cualquier módulo que toque
// la BD, porque el driver se elige al cargar src/config/db.ts.

import path from 'path';
import os from 'os';
import fs from 'fs';
import http from 'http';

process.env.DB_TYPE = 'sqlite';
process.env.DB_FILENAME = path.join(
  os.tmpdir(),
  `worklyst-agent-stream-test-${process.pid}-${Date.now()}.sqlite`
);
// Secret de JWT para firmar tokens válidos en los tests de la ruta HTTP.
process.env.JWT_ACCESS_SECRET = 'test-access-secret';

// Aliases de módulos (solo tipos, se borran en compilación)
type AgentRoutesModule = typeof import('../../../routes/agentRoutes');
type ModelRouterModule = typeof import('../providers/ModelRouter');
type MockProviderModule = typeof import('../providers/MockProvider');
type DbModule = typeof import('../../../config/db');
// Type-only import (se borra en compilación): da el tipo de clase para las
// anotaciones, sin cargar el módulo antes de fijar las variables de entorno.
// Con alias para no chocar con el binding local del require diferido.
import type { ModelRouter as ModelRouterType } from '../providers/ModelRouter';
import type { AgentStreamEvent } from '../AgentService';
import type { MockBehavior } from '../providers/MockProvider';
import type { LLMProvider, Message, ToolDefinition, ChatOptions, LLMResponse, StreamEvent } from '../providers/types';

// Requires diferidos: el módulo de BD debe cargarse DESPUÉS de fijar las variables.
const { createAgentRouter } = require('../../../routes/agentRoutes') as AgentRoutesModule;
const { ModelRouter } = require('../providers/ModelRouter') as ModelRouterModule;
const { MockProvider } = require('../providers/MockProvider') as MockProviderModule;
const db = require('../../../config/db').default as DbModule['default'];
const { ejecutar: dbEjecutar } = require('../../../config/db') as DbModule;
// El middleware de auth usa el configLoader: se requiere tras fijar JWT_ACCESS_SECRET.
const config = (require('../../../config/configLoader') as typeof import('../../../config/configLoader')).default();
const jwt = require('jsonwebtoken') as typeof import('jsonwebtoken');
const express = require('express') as typeof import('express');

// Crea en SQLite las tablas necesarias para los tests con la misma DDL que
// inicializarTablas. No se usa inicializarTablas porque contiene pasos
// exclusivos de PostgreSQL (DELETE ... USING, ON CONFLICT) que SQLite no admite.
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

// Provider de pruebas que SÍ implementa chatStream: emite tokens progresivos.
class StreamingProvider implements LLMProvider {
  name = 'streaming';
  model = 'stream-model';
  attempts = 0;

  async chat(): Promise<LLMResponse> {
    this.attempts += 1;
    return { content: 'respuesta completa de chat()', finishReason: 'stop' };
  }

  async *chatStream(
    _messages: Message[],
    _tools?: ToolDefinition[],
    _options?: ChatOptions
  ): AsyncGenerator<StreamEvent> {
    this.attempts += 1;
    for (const delta of ['Hola', ' ', 'mundo']) {
      yield { type: 'token', delta };
    }
    yield { type: 'done', usage: { tokensIn: 3, tokensOut: 3 } };
  }
}

// Provider que emite un token y LUEGO falla: simula un fallo del proveedor a
// mitad del stream (ya se emitió contenido parcial → evento error, sin
// degradación ni fallback).
class MidStreamFailureProvider implements LLMProvider {
  name = 'mid-fail';
  model = 'mid-fail-model';

  async chat(): Promise<LLMResponse> {
    return { content: 'no debería usarse (el fallo ocurre en el stream)', finishReason: 'stop' };
  }

  async *chatStream(
    _messages: Message[],
    _tools?: ToolDefinition[],
    _options?: ChatOptions
  ): AsyncGenerator<StreamEvent> {
    yield { type: 'token', delta: 'texto parcial' };
    throw new Error('fallo a mitad del stream');
  }
}

// Router de pruebas con un único provider mock (sin red ni cuota).
function buildRouter(provider: LLMProvider): ModelRouterType {
  return new ModelRouter({
    providers: { mock: provider },
    primary: 'mock',
    fallbacks: [],
    requestTimeoutMs: 500,
  });
}

// Servidor HTTP efímero con el router del agente y dependencias mock.
interface TestServer {
  baseUrl: string;
  close: () => Promise<void>;
}

async function startTestServer(deps: {
  router: ModelRouterType;
  toolExecutor?: { execute: (name: string, args: Record<string, unknown>, userId: string) => Promise<unknown> };
}): Promise<TestServer> {
  const app = express();
  app.use(express.json());
  app.use('/api/agent', createAgentRouter(deps));

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  const port = typeof address === 'object' && address !== null ? address.port : 0;
  const baseUrl = `http://127.0.0.1:${port}`;

  return {
    baseUrl,
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
      }),
  };
}

// JWT válido para el middleware verificarToken (misma firma que el backend).
function authHeader(userId: string): Record<string, string> {
  const token = jwt.sign({ id: userId, email: 'usuario@test.local' }, config.jwt.accessTokenSecret);
  return { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` };
}

// Parsea el cuerpo de una respuesta SSE en eventos { event, data }.
interface SseEvent {
  event: string;
  data: AgentStreamEvent;
}

function parseSse(raw: string): SseEvent[] {
  return raw
    .split('\n\n')
    .filter((block) => block.trim().length > 0)
    .map((block) => {
      let event = 'message';
      let data = '';
      for (const line of block.split('\n')) {
        if (line.startsWith('event:')) event = line.slice('event:'.length).trim();
        else if (line.startsWith('data:')) data += line.slice('data:'.length).trim();
      }
      return { event, data: JSON.parse(data) as AgentStreamEvent };
    });
}

async function main(): Promise<void> {
  console.log('\nStreaming SSE del agente (HU-03)');

  await db.conectar();
  await crearTablasTest();

  const USER_A = '11111111-1111-4111-8111-111111111111';
  const USER_B = '22222222-2222-4222-8222-222222222222';
  // sessionId creado por el primer test (se reutiliza para verificar la persistencia).
  let streamSessionId: string | undefined;

  await test('POST /chat/stream devuelve SSE con meta, token y done en orden', async () => {
    const provider = new MockProvider({ type: 'text', content: 'Tienes 3 proyectos activos.' });
    const server = await startTestServer({
      router: buildRouter(provider),
      toolExecutor: { execute: async () => ({ success: true }) },
    });

    try {
      const response = await fetch(`${server.baseUrl}/api/agent/chat/stream`, {
        method: 'POST',
        headers: authHeader(USER_A),
        body: JSON.stringify({ message: 'qué proyectos tengo' }),
      });

      assert(response.status === 200, `esperaba 200, llegó ${response.status}`);
      assert(
        (response.headers.get('content-type') ?? '').includes('text/event-stream'),
        `content-type incorrecto: ${response.headers.get('content-type')}`
      );
      assert(
        (response.headers.get('cache-control') ?? '').includes('no-cache'),
        'falta Cache-Control: no-cache'
      );

      const events = parseSse(await response.text());
      const types = events.map((event) => event.event);
      assert(types[0] === 'meta', `el primer evento debía ser meta; orden: ${types.join(',')}`);
      assert(types.includes('token'), `faltan eventos token; orden: ${types.join(',')}`);
      assert(types[types.length - 1] === 'done', `el último evento debía ser done; orden: ${types.join(',')}`);

      const meta = events[0].data as Extract<AgentStreamEvent, { type: 'meta' }>;
      assert(meta.sessionId.length > 0, 'meta sin sessionId');
      assert(meta.provider === 'mock', `provider inesperado en meta: ${meta.provider}`);

      const tokens = events
        .filter((event) => event.event === 'token')
        .map((event) => (event.data as Extract<AgentStreamEvent, { type: 'token' }>).delta)
        .join('');
      assert(tokens === 'Tienes 3 proyectos activos.', `contenido incorrecto: "${tokens}"`);

      const done = events[types.length - 1].data as Extract<AgentStreamEvent, { type: 'done' }>;
      assert(done.reply === 'Tienes 3 proyectos activos.', 'done.reply incorrecto');
      assert(done.mode === 'full', `mode incorrecto: ${done.mode}`);
      assert(Array.isArray(done.toolCallsUsed), 'done sin toolCallsUsed');

      // El sessionId de meta se usa en el siguiente test para verificar la persistencia.
      streamSessionId = meta.sessionId;
    } finally {
      await server.close();
    }
  });

  await test('el historial se persiste al final del stream (igual que /chat)', async () => {
    const { getHistory } = require('../history/HistoryStore') as typeof import('../history/HistoryStore');
    assert(typeof streamSessionId === 'string' && streamSessionId.length > 0, 'el test anterior debía dejar un sessionId');

    const history = await getHistory(streamSessionId!, 10, USER_A);
    assert(history.length === 2, `esperaba 2 mensajes persistidos, llegó ${history.length}`);
    assert(history[0].role === 'user' && history[0].content === 'qué proyectos tengo', 'mensaje de usuario no persistido');
    assert(history[1].role === 'assistant' && history[1].content === 'Tienes 3 proyectos activos.', 'respuesta del agente no persistida');
  });

  await test('provider con chatStream: tokens progresivos y done con usage', async () => {
    const provider = new StreamingProvider();
    const server = await startTestServer({
      router: buildRouter(provider),
      toolExecutor: { execute: async () => ({ success: true }) },
    });

    try {
      const response = await fetch(`${server.baseUrl}/api/agent/chat/stream`, {
        method: 'POST',
        headers: authHeader(USER_A),
        body: JSON.stringify({ message: 'saluda' }),
      });

      assert(response.status === 200, `esperaba 200, llegó ${response.status}`);
      const events = parseSse(await response.text());
      const types = events.map((event) => event.event);
      assert(types[0] === 'meta', `el primer evento debía ser meta; orden: ${types.join(',')}`);

      const meta = events[0].data as Extract<AgentStreamEvent, { type: 'meta' }>;
      assert(meta.provider === 'streaming', `provider incorrecto: ${meta.provider}`);
      assert(meta.model === 'stream-model', `model incorrecto: ${meta.model}`);

      const tokenDeltas = events
        .filter((event) => event.event === 'token')
        .map((event) => (event.data as Extract<AgentStreamEvent, { type: 'token' }>).delta);
      assert(
        JSON.stringify(tokenDeltas) === JSON.stringify(['Hola', ' ', 'mundo']),
        `deltas incorrectos: ${JSON.stringify(tokenDeltas)}`
      );

      const done = events[types.length - 1].data as Extract<AgentStreamEvent, { type: 'done' }>;
      assert(done.reply === 'Hola mundo', `reply incorrecto: ${done.reply}`);
      assert(provider.attempts === 1, 'con chatStream solo debía consumirse el stream (sin chat())');
    } finally {
      await server.close();
    }
  });

  await test('flujo con tool calls: eventos tool start/end y respuesta final', async () => {
    const script: MockBehavior[] = [
      { type: 'toolCall', name: 'list_projects', args: {} },
      { type: 'text', content: 'Tienes 2 proyectos: Tienda y Blog.' },
    ];
    const provider = new MockProvider((attempt) => script[attempt - 1], { name: 'mock' });
    const executed: string[] = [];
    const server = await startTestServer({
      router: buildRouter(provider),
      toolExecutor: {
        execute: async (name: string) => {
          executed.push(name);
          return { success: true, projects: ['Tienda', 'Blog'] };
        },
      },
    });

    try {
      const response = await fetch(`${server.baseUrl}/api/agent/chat/stream`, {
        method: 'POST',
        headers: authHeader(USER_A),
        body: JSON.stringify({ message: 'lista mis proyectos' }),
      });

      assert(response.status === 200, `esperaba 200, llegó ${response.status}`);
      const events = parseSse(await response.text());
      const types = events.map((event) => event.event);

      assert(types[0] === 'meta', `el primer evento debía ser meta; orden: ${types.join(',')}`);
      assert(types.includes('tool'), `faltan eventos tool; orden: ${types.join(',')}`);

      const toolEvents = events
        .filter((event) => event.event === 'tool')
        .map((event) => event.data as Extract<AgentStreamEvent, { type: 'tool' }>);
      assert(
        toolEvents.length === 2 &&
          toolEvents[0].status === 'start' &&
          toolEvents[1].status === 'end' &&
          toolEvents[0].name === 'list_projects',
        `eventos tool incorrectos: ${JSON.stringify(toolEvents)}`
      );
      assert(executed.includes('list_projects'), 'la tool no se ejecutó');
      assert(provider.attempts === 2, `esperaba 2 llamadas LLM, llegaron ${provider.attempts}`);

      const done = events[types.length - 1].data as Extract<AgentStreamEvent, { type: 'done' }>;
      assert(done.reply.includes('Tienda'), `reply incorrecto: ${done.reply}`);
      assert(done.toolCallsUsed.includes('list_projects'), 'done sin toolCallsUsed correcto');
    } finally {
      await server.close();
    }
  });

  await test('todos los providers fallan antes de emitir tokens → modo básico vía SSE', async () => {
    // HU-05: fallo de TODOS los providers SIN contenido previo → degradación:
    // el stream responde 200 con meta/token/done (provider 'fallback-db',
    // mode 'basic') y la respuesta básica de DB + plantilla.
    const { BASIC_UNAVAILABLE } = require('../basicMode') as typeof import('../basicMode');
    const provider = new MockProvider({ type: 'error', message: 'falló el mock' });
    const server = await startTestServer({
      router: buildRouter(provider),
      toolExecutor: { execute: async () => ({ success: true }) },
    });

    try {
      const response = await fetch(`${server.baseUrl}/api/agent/chat/stream`, {
        method: 'POST',
        headers: authHeader(USER_A),
        body: JSON.stringify({ message: 'hola' }),
      });

      assert(response.status === 200, `esperaba 200, llegó ${response.status}`);
      assert(
        (response.headers.get('content-type') ?? '').includes('text/event-stream'),
        `content-type incorrecto: ${response.headers.get('content-type')}`
      );

      const events = parseSse(await response.text());
      const types = events.map((event) => event.event);
      assert(types[0] === 'meta', `el primer evento debía ser meta; orden: ${types.join(',')}`);
      assert(types.includes('token'), `faltan eventos token; orden: ${types.join(',')}`);
      assert(types[types.length - 1] === 'done', `el último evento debía ser done; orden: ${types.join(',')}`);

      const meta = events[0].data as Extract<AgentStreamEvent, { type: 'meta' }>;
      assert(meta.provider === 'fallback-db', `provider de meta incorrecto: ${meta.provider}`);

      const tokens = events
        .filter((event) => event.event === 'token')
        .map((event) => (event.data as Extract<AgentStreamEvent, { type: 'token' }>).delta)
        .join('');
      assert(tokens === BASIC_UNAVAILABLE, `respuesta básica incorrecta: "${tokens}"`);

      const done = events[types.length - 1].data as Extract<AgentStreamEvent, { type: 'done' }>;
      assert(done.mode === 'basic', `mode incorrecto: ${done.mode}`);
      assert(done.provider === 'fallback-db', `provider incorrecto: ${done.provider}`);
      assert(done.reply === BASIC_UNAVAILABLE, `done.reply incorrecto: ${done.reply}`);
    } finally {
      await server.close();
    }
  });

  await test('fallo del provider tras emitir tokens parciales → evento error (sin degradación)', async () => {
    // Con contenido ya emitido no hay degradación ni fallback: el stream
    // termina con el evento `error` para que el cliente lo renderice.
    const server = await startTestServer({
      router: buildRouter(new MidStreamFailureProvider()),
      toolExecutor: { execute: async () => ({ success: true }) },
    });

    try {
      const response = await fetch(`${server.baseUrl}/api/agent/chat/stream`, {
        method: 'POST',
        headers: authHeader(USER_A),
        body: JSON.stringify({ message: 'hola' }),
      });

      assert(response.status === 200, `esperaba 200, llegó ${response.status}`);
      const events = parseSse(await response.text());
      const types = events.map((event) => event.event);

      assert(types[0] === 'meta', `el primer evento debía ser meta; orden: ${types.join(',')}`);
      assert(types.includes('token'), `el stream debía emitir tokens parciales; orden: ${types.join(',')}`);
      assert(types[types.length - 1] === 'error', `el último evento debía ser error; orden: ${types.join(',')}`);

      const error = events[types.length - 1].data as Extract<AgentStreamEvent, { type: 'error' }>;
      assert(
        error.message === 'El agente no pudo completar la respuesta. Inténtalo de nuevo.',
        `mensaje de error incorrecto: ${error.message}`
      );
    } finally {
      await server.close();
    }
  });

  await test('sessionId ajeno responde 404 como JSON antes del stream', async () => {
    const { createSession } = require('../history/HistoryStore') as typeof import('../history/HistoryStore');
    const foreignSessionId = await createSession(USER_B);

    const provider = new MockProvider({ type: 'text', content: 'hola' });
    const server = await startTestServer({
      router: buildRouter(provider),
      toolExecutor: { execute: async () => ({ success: true }) },
    });

    try {
      const response = await fetch(`${server.baseUrl}/api/agent/chat/stream`, {
        method: 'POST',
        headers: authHeader(USER_A),
        body: JSON.stringify({ message: 'hola', sessionId: foreignSessionId }),
      });

      assert(response.status === 404, `esperaba 404, llegó ${response.status}`);
      assert(provider.attempts === 0, 'no debía llamarse al LLM con una sesión ajena');
      const body = (await response.json()) as { error?: string };
      assert(body.error === 'Sesión no encontrada', `error incorrecto: ${body.error}`);
    } finally {
      await server.close();
    }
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
