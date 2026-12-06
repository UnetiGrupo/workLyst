// Tests del historial de conversación del agente (HU-02, spec 002).
// El backend no tiene runner de tests configurado (sin vitest/jest), así que este
// archivo es ejecutable directamente con ts-node:
//   pnpm --filter @worklyst/backend exec ts-node -r tsconfig-paths/register src/services/agent/__tests__/HistoryStore.test.ts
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
  `worklyst-agent-history-test-${process.pid}-${Date.now()}.sqlite`
);

// Aliases de módulos (solo tipos, se borran en compilación)
type HistoryStoreModule = typeof import('../history/HistoryStore');
type AgentServiceModule = typeof import('../AgentService');
type ModelRouterModule = typeof import('../providers/ModelRouter');
type MockProviderModule = typeof import('../providers/MockProvider');
type DbModule = typeof import('../../../config/db');
import type { MockBehavior } from '../providers/MockProvider';
import type { LLMProvider, Message, ToolDefinition, ChatOptions, LLMResponse } from '../providers/types';
import type { DescriptionImprover } from '../tools/DescriptionImprover';

// Requires diferidos: el módulo de BD debe cargarse DESPUÉS de fijar las variables.
const {
  createSession,
  getSession,
  appendMessage,
  getHistory,
  getMessageCount,
  cleanupOldSessions,
  SessionNotFoundError,
} = require('../history/HistoryStore') as HistoryStoreModule;
const { AgentService } = require('../AgentService') as AgentServiceModule;
const { ModelRouter } = require('../providers/ModelRouter') as ModelRouterModule;
const { MockProvider } = require('../providers/MockProvider') as MockProviderModule;
// Patrón de las suites que pasan (AgentStream/QuotaGuard): requiere diferido
// con la ruta relativa correcta (../../../config/db) DESPUÉS de fijar
// DB_TYPE/DB_FILENAME; el driver sqlite se elige al cargar el módulo.
const db = require('../../../config/db').default as DbModule['default'];
const { ejecutar: dbEjecutar } = require('../../../config/db') as DbModule;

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

// Provider que graba los mensajes enviados al LLM y delega en un MockProvider.
// Permite verificar exactamente qué historial se reenvía en cada request.
class RecordingProvider implements LLMProvider {
  name: string;
  calls: Message[][] = [];
  private inner: LLMProvider;

  constructor(inner: LLMProvider) {
    this.inner = inner;
    this.name = inner.name;
  }

  async chat(messages: Message[], tools?: ToolDefinition[], options?: ChatOptions): Promise<LLMResponse> {
    // Snapshot de cada mensaje (no la referencia): el AgentLoop MUTA el mismo
    // array `messages` durante el request (añade assistant/tool calls), así
    // que sin copia los asserts posteriores verían el historial crecido.
    this.calls.push(messages.map((message) => ({ ...message })));
    return this.inner.chat(messages, tools, options);
  }
}

// Router de pruebas con un único provider mock (sin red ni cuota).
function buildRouter(provider: LLMProvider) {
  return new ModelRouter({
    providers: { mock: provider },
    primary: 'mock',
    fallbacks: [],
    requestTimeoutMs: 500,
  });
}

async function main(): Promise<void> {
  console.log('\nHistorial del agente (HU-02)');

  await db.conectar();
  await crearTablasTest();

  const USER_A = '11111111-1111-4111-8111-111111111111';
  const USER_B = '22222222-2222-4222-8222-222222222222';

  await test('la sesión de otro usuario no es visible ni continuable (404)', async () => {
    const sessionId = await createSession(USER_A);

    // Lectura directa del store: getSession filtra por user_id
    const foreignSession = await getSession(USER_B, sessionId);
    assert(foreignSession === null, 'getSession debía devolver null para un usuario ajeno');

    const ownerSession = await getSession(USER_A, sessionId);
    assert(ownerSession !== null && ownerSession.id === sessionId, 'el dueño sí debe ver su sesión');

    // A través del servicio: sessionId ajeno lanza SessionNotFoundError (la ruta responde 404)
    const executor = {
      execute: async () => ({ success: true }),
    };
    const provider = new MockProvider({ type: 'text', content: 'hola' });
    const service = new AgentService({
      router: new ModelRouter({
        providers: { mock: provider },
        primary: 'mock',
        fallbacks: [],
        requestTimeoutMs: 500,
      }),
      toolExecutor: executor,
    });

    let thrown: unknown;
    try {
      await service.processMessage(USER_B, 'hola de nuevo', sessionId);
    } catch (error) {
      thrown = error;
    }
    assert(thrown instanceof SessionNotFoundError, 'no lanzó SessionNotFoundError');
  });

  await test('el historial reenviado solo contiene texto user/assistant, nunca tool calls', async () => {
    // Sesión con tool calls y mensajes de sistema persistidos a mano:
    // getHistory solo debe devolver los user/assistant.
    const sessionId = await createSession(USER_A);
    await appendMessage(sessionId, { role: 'user', content: 'mejora la descripción' });
    await appendMessage(sessionId, {
      role: 'assistant',
      content: 'Propuesta: gestor de tareas con métricas.',
    });
    await appendMessage(sessionId, {
      role: 'tool',
      toolCallId: 'call_1',
      name: 'improve_description',
      content: '{"improvedDescription":"..."}',
    });
    await appendMessage(sessionId, { role: 'system', content: 'recordatorio interno' });
    await appendMessage(sessionId, { role: 'user', content: 'sí, aplícala' });

    const history = await getHistory(sessionId, 10, USER_A);
    assert(history.length === 3, `esperaba 3 mensajes de historial, llegó ${history.length}`);
    assert(
      history.every((message) => message.role === 'user' || message.role === 'assistant'),
      'el historial no debe contener roles tool/system'
    );
    assert(
      history.every((message) => typeof message.content === 'string'),
      'el historial debe ser texto plano'
    );
  });

  await test('getHistory respeta la ventana de últimos N mensajes en orden ASC', async () => {
    const sessionId = await createSession(USER_A);
    // u1,a1,u2,a2,...,u7,a7,u8 = 15 mensajes en total (8 usuarios, 7 asistentes).
    for (let i = 1; i <= 8; i++) {
      await appendMessage(sessionId, { role: 'user', content: `u${i}` });
      if (i < 8) {
        await appendMessage(sessionId, { role: 'assistant', content: `a${i}` });
      }
    }

    const history = await getHistory(sessionId, 10, USER_A);
    assert(history.length === 10, `esperaba 10 mensajes, llegó ${history.length}`);
    // Últimos 10 de la secuencia u1,a1,...,a7,u8 (15 en total) → empieza en a3
    assert(history[0].content === 'a3', `esperaba a3, llegó ${history[0].content}`);
    assert(history[9].content === 'u8', `esperaba u8, llegó ${history[9].content}`);
    assert(
      history.every((message, index) =>
        index % 2 === 0 ? message.role === 'assistant' : message.role === 'user'
      ),
      'el orden cronológico no se conserva'
    );
  });

  await test('cleanupOldSessions borra sesiones y mensajes con más de 30 días', async () => {
    const sessionId = await createSession(USER_A);
    await appendMessage(sessionId, { role: 'user', content: 'mensaje antiguo' });
    await appendMessage(sessionId, { role: 'assistant', content: 'respuesta antigua' });

    // Se retrodatan manualmente la sesión y sus mensajes a hace 31 días
    const oldDate = new Date(Date.now() - 31 * 24 * 60 * 60 * 1000).toISOString();
    await dbEjecutar(`UPDATE agent_sessions SET updated_at = $1 WHERE id = $2`, [oldDate, sessionId]);
    await dbEjecutar(`UPDATE agent_messages SET created_at = $1 WHERE session_id = $2`, [oldDate, sessionId]);

    await cleanupOldSessions(30);

    assert((await getSession(USER_A, sessionId)) === null, 'la sesión antigua debía borrarse');
    const history = await getHistory(sessionId, 10);
    assert(history.length === 0, 'los mensajes de la sesión antigua debían borrarse');
  });

  await test('follow-up "sí, aplícala" en la misma sesión ejecuta la tool de actualización', async () => {
    // AC HU-02 + auditoría (AC HU-04): "mejora la descripción del proyecto X"
    // ya NO es un tool call — es un paso posterior determinista (DescriptionImprover)
    // que agrega la propuesta a la respuesta final. El follow-up "sí, aplícala"
    // en la MISMA sesión ejecuta update_project y confirma. El historial
    // persiste ambos intercambios.
    const propuesta = 'Gestor de proyectos con seguimiento de avance y recordatorios.';
    const script: MockBehavior[] = [
      { type: 'text', content: 'Claro, genero una propuesta de descripción.' },
      {
        type: 'toolCall',
        name: 'update_project',
        args: { projectId: 'p1', description: propuesta },
      },
      { type: 'text', content: 'Listo, apliqué la nueva descripción al proyecto.' },
    ];
    const mock = new MockProvider((attempt) => script[attempt - 1], { name: 'mock' });
    const provider = new RecordingProvider(mock);

    // Ejecutor de tools simulado: graba las llamadas sin tocar la BD real
    const executed: Array<{ name: string; args: Record<string, any>; userId: string }> = [];
    const toolExecutor = {
      execute: async (toolName: string, args: Record<string, any>, userId: string) => {
        executed.push({ name: toolName, args, userId });
        // Para la resolución de entidad del paso posterior (list_projects)
        if (toolName === 'list_projects') {
          return [{ id: 'p1', name: 'Mi App', description: 'app', status: 'active' }];
        }
        return { success: true, id: 'p1' };
      },
    };
    // Mejorador de descripciones simulado: no gasta LLM real
    const descriptionImprover = {
      improve: async (): Promise<string> => `Descripción mejorada: ${propuesta}`,
    } satisfies Pick<DescriptionImprover, 'improve'>;

    const service = new AgentService({
      router: new ModelRouter({
        providers: { mock: provider },
        primary: 'mock',
        fallbacks: [],
        requestTimeoutMs: 500,
      }),
      toolExecutor,
      descriptionImprover,
    });

    // Request 1: propuesta de mejora (paso posterior determinista, NO tool call)
    const first = await service.processMessage(USER_A, 'mejora la descripción del proyecto Mi App');
    assert(typeof first.sessionId === 'string' && first.sessionId.length > 0, 'sessionId ausente en la primera respuesta');
    assert(first.reply.includes(propuesta), 'la respuesta debía contener la propuesta');
    assert(
      !first.toolCallsUsed.includes('improve_description'),
      'improve_description ya NO debe aparecer como tool call (AC HU-04 de la auditoría)'
    );

    // Request 2 (misma sesión): el follow-up dispara update_project
    const second = await service.processMessage(USER_A, 'sí, aplícala', first.sessionId);
    assert(second.sessionId === first.sessionId, 'el sessionId debía reutilizarse');
    assert(second.reply.includes('apliqué'), 'la respuesta final no fue la esperada');
    assert(
      executed.some((call) => call.name === 'update_project' && call.args.description === propuesta && call.userId === USER_A),
      `update_project no se ejecutó con los argumentos esperados: ${JSON.stringify(executed)}`
    );

    // El historial reenviado en el follow-up no debe contener tool calls:
    // primera llamada de la request 2 = [system, user1, assistant1(propuesta), user2]
    const followUpCall = provider.calls[1];
    assert(followUpCall !== undefined, 'el follow-up no llegó al LLM');
    assert(followUpCall.length === 4, `esperaba 4 mensajes en el follow-up, llegó ${followUpCall.length}`);
    assert(followUpCall[0].role === 'system', 'el primer mensaje debía ser el system prompt');
    assert(followUpCall[1].role === 'user' && followUpCall[1].content === 'mejora la descripción del proyecto Mi App', 'el mensaje original del usuario debía estar en el historial');
    assert(followUpCall[2].role === 'assistant' && (followUpCall[2].content?.includes(propuesta) ?? false), 'la propuesta previa debía estar en el historial');
    assert(
      followUpCall.every((message) => !('toolCalls' in message) || message.toolCalls === undefined),
      'el historial reenviado no debe contener tool calls'
    );
    assert(
      followUpCall.every((message) => message.role !== 'tool'),
      'el historial reenviado no debe contener mensajes de tool'
    );
    assert(followUpCall[3].role === 'user' && followUpCall[3].content === 'sí, aplícala', 'el mensaje actual debía ir al final');

    // Persistencia (AC HU-02): exactamente los 4 mensajes visibles de ambos
    // intercambios, sin tools ni systems
    const stored = await getHistory(first.sessionId, 10, USER_A);
    assert(stored.length === 4, `esperaba 4 mensajes persistidos, llegó ${stored.length}`);
    assert(
      stored.every((message) => message.role === 'user' || message.role === 'assistant'),
      'solo deben persistirse user/assistant'
    );
    assert(
      stored[0].content === 'mejora la descripción del proyecto Mi App' && stored[1].content?.includes(propuesta),
      'el primer intercambio (petición + propuesta) debía persistirse'
    );
    assert(
      stored[2].content === 'sí, aplícala' && stored[3].content?.includes('apliqué'),
      'el segundo intercambio (follow-up + confirmación) debía persistirse'
    );
  });

  // ---- Resumen automático de historial (AGENT_HISTORY_SUMMARY, false por defecto) ----

  // Sesión con resumen generado (la crea el test del flag=true para el siguiente)
  let summarySessionId: string | undefined;

  // Deja 8 mensajes previos en la sesión: tras el request serán 10 (múltiplo de 10).
  async function dejarOchoMensajes(sessionId: string): Promise<void> {
    for (let i = 1; i <= 4; i++) {
      await appendMessage(sessionId, { role: 'user', content: `u${i}` });
      await appendMessage(sessionId, { role: 'assistant', content: `a${i}` });
    }
  }

  await test('con AGENT_HISTORY_SUMMARY=false no se genera resumen', async () => {
    process.env.AGENT_HISTORY_SUMMARY = 'false';
    const sessionId = await createSession(USER_A);
    await dejarOchoMensajes(sessionId);

    const provider = new RecordingProvider(new MockProvider({ type: 'text', content: 'respuesta normal' }));
    const service = new AgentService({
      router: buildRouter(provider),
      toolExecutor: { execute: async () => ({ success: true }) },
    });

    const result = await service.processMessage(USER_A, 'otra pregunta', sessionId);
    assert(result.sessionId === sessionId, 'el sessionId debía reutilizarse');

    // Solo la llamada normal: el LLM no debió invocarse para resumir
    assert(provider.calls.length === 1, `no debía llamarse al LLM para resumir; llamadas: ${provider.calls.length}`);

    const session = await getSession(USER_A, sessionId);
    assert(
      !session?.summary,
      `el resumen no debía generarse con el flag desactivado; summary: ${session?.summary}`
    );
  });

  await test('con AGENT_HISTORY_SUMMARY=true y 10 mensajes exactos se genera y guarda el resumen', async () => {
    process.env.AGENT_HISTORY_SUMMARY = 'true';
    const sessionId = await createSession(USER_A);
    await dejarOchoMensajes(sessionId);

    const resumen = 'Resumen: el usuario trabajó en mejoras de descripción de proyectos.';
    const provider = new RecordingProvider(
      new MockProvider((attempt): MockBehavior =>
        attempt === 1
          ? { type: 'text', content: 'respuesta normal' }
          : { type: 'text', content: resumen }
      )
    );
    const service = new AgentService({
      router: buildRouter(provider),
      toolExecutor: { execute: async () => ({ success: true }) },
    });

    await service.processMessage(USER_A, 'otra pregunta más', sessionId);

    // Dos llamadas: la normal y la de resumen
    assert(provider.calls.length === 2, `esperaba 2 llamadas LLM, llegaron ${provider.calls.length}`);

    const summaryCall = provider.calls[1];
    assert(summaryCall !== undefined, 'no hubo llamada de resumen');
    assert(
      summaryCall[0].role === 'system' && (summaryCall[0].content?.includes('resume') ?? false),
      'la llamada de resumen debía llevar un system prompt de resumen'
    );
    assert(
      summaryCall.some((m) => m.role === 'user' && m.content?.includes('Resume esta conversación en 2-3 oraciones')),
      'falta la instrucción de resumen en la llamada'
    );
    assert(summaryCall.length === 2, 'la llamada de resumen no debía incluir historial ni tools');

    // El resumen devuelto por el LLM queda guardado en agent_sessions.summary
    const session = await getSession(USER_A, sessionId);
    assert(
      session?.summary === resumen,
      `el resumen debía guardarse tal cual; llegó: ${session?.summary}`
    );

    // Tras el request la sesión tiene exactamente 10 mensajes
    const count = await getMessageCount(sessionId);
    assert(count === 10, `esperaba 10 mensajes, llegó ${count}`);

    // La sesión con resumen queda disponible para el test de inyección
    summarySessionId = sessionId;
  });

  await test('si existe summary se inyecta como system después del prompt principal', async () => {
    // Reutiliza la sesión del test anterior: ya tiene resumen y 10 mensajes.
    // Tras este request habrá 12 mensajes (no múltiplo de 10): sin llamada de resumen.
    const sessionId = summarySessionId;
    assert(sessionId !== undefined, 'la sesión con resumen no existe (falló el test anterior)');

    const provider = new RecordingProvider(new MockProvider({ type: 'text', content: 'respuesta con contexto' }));
    const service = new AgentService({
      router: buildRouter(provider),
      toolExecutor: { execute: async () => ({ success: true }) },
    });

    await service.processMessage(USER_A, 'continúa por favor', sessionId);
    assert(provider.calls.length === 1, `no debía regenerarse el resumen (12 mensajes); llamadas: ${provider.calls.length}`);

    const first = provider.calls[0];
    assert(first[0].role === 'system' && !first[0].content?.includes('Resumen de conversaciones anteriores'), 'el system prompt principal debía ir primero');
    assert(
      first[1].role === 'system' && (first[1].content?.startsWith('Resumen de conversaciones anteriores: ') ?? false),
      'el resumen debía inyectarse como system tras el prompt principal'
    );
    assert(
      (first[1].content?.includes('el usuario trabajó en mejoras de descripción') ?? false),
      'el resumen inyectado no coincide con el guardado'
    );
    // Entre el resumen y el mensaje actual va solo el historial user/assistant
    assert(
      first.slice(2, -1).every((m) => m.role === 'user' || m.role === 'assistant'),
      'tras el resumen debía venir el historial (solo user/assistant)'
    );
    assert(
      first[first.length - 1].role === 'user' && first[first.length - 1].content === 'continúa por favor',
      'el mensaje actual debía ir al final'
    );
  });

  // Se restaura el flag para no contaminar otros tests del mismo proceso
  delete process.env.AGENT_HISTORY_SUMMARY;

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
