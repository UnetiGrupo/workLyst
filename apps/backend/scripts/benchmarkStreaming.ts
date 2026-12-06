// benchmarkStreaming.ts (AC HU-03, spec 002): mide la latencia time-to-first-token
// del endpoint de streaming del agente.
//
// Modos de uso:
//
// 1) MOCK (default, sin red ni API keys): levanta un servidor HTTP efímero con
//    el router del agente y un provider mock que emite tokens progresivos, y
//    envía N peticiones conversacionales a POST /api/agent/chat/stream.
//    Sirve para detectar regresiones de latencia del pipeline (SSE + loop).
//
//    pnpm --filter @worklyst/backend exec ts-node -r tsconfig-paths/register scripts/benchmarkStreaming.ts
//
// 2) CONTRA PROVIDERS REALES (documentación de cómo medir p50 real; NO es
//    medible en CI porque depende del proveedor y de la red): apunta el script
//    a un backend en marcha con providers reales configurados:
//
//      AGENT_BENCHMARK_URL=http://localhost:4000 \
//      AGENT_BENCHMARK_TOKEN=<JWT de sesión> \
//      AGENT_BENCHMARK_API_KEY=<VITE_API_KEY del backend> \
//      AGENT_BENCHMARK_REQUESTS=20 \
//      pnpm --filter @worklyst/backend exec ts-node -r tsconfig-paths/register scripts/benchmarkStreaming.ts
//
//    Con AGENT_BENCHMARK_URL definido, el script NO levanta servidor mock: mide
//    el backend real (latencias dependientes del proveedor y de la red).
//
// Reporte: p50, p95 y max del time-to-first-token (primer evento `token`),
// que es lo que mide el AC de HU-03 ("primer token < 2 s, p50 local").

import path from 'path';
import os from 'os';
import fs from 'fs';
import http from 'http';

// BD temporal solo para el modo mock (el AgentService exige tablas de sesión).
const isMockMode = !process.env.AGENT_BENCHMARK_URL;

if (isMockMode) {
  process.env.DB_TYPE = 'sqlite';
  process.env.DB_FILENAME = path.join(
    os.tmpdir(),
    `worklyst-agent-benchmark-${process.pid}-${Date.now()}.sqlite`
  );
  process.env.JWT_ACCESS_SECRET = 'benchmark-secret';
}

type AgentRoutesModule = typeof import('../src/routes/agentRoutes');
type ModelRouterModule = typeof import('../src/services/agent/providers/ModelRouter');
type MockProviderModule = typeof import('../src/services/agent/providers/MockProvider');
type DbModule = typeof import('../src/config/db');

// Requires diferidos: la BD debe cargarse DESPUÉS de fijar las variables.
const { createAgentRouter } = require('../src/routes/agentRoutes') as AgentRoutesModule;
const { ModelRouter } = require('../src/services/agent/providers/ModelRouter') as ModelRouterModule;
const { MockProvider } = require('../src/services/agent/providers/MockProvider') as MockProviderModule;
const db = require('../src/config/db').default as DbModule['default'];
const config = (require('../src/config/configLoader') as typeof import('../src/config/configLoader')).default();
const jwt = require('jsonwebtoken') as typeof import('jsonwebtoken');
const express = require('express') as typeof import('express');

const REQUESTS = Number(process.env.AGENT_BENCHMARK_REQUESTS || 20);
const USER_ID = '99999999-9999-4999-8999-999999999999';

// Provider mock con streaming progresivo: simula el primer token tras ~200 ms
// (latencia típica de un LLM free-tier) y luego emite deltas.
class BenchmarkProvider {
  name = 'benchmark-mock';
  model = 'benchmark-model';

  async *chatStream(): AsyncGenerator<{ type: string; delta?: string }> {
    await new Promise((resolve) => setTimeout(resolve, 200));
    for (const delta of ['Hola', ', ', 'tengo ', 'tu ', 'contexto ', 'listo.']) {
      yield { type: 'token', delta };
    }
    yield { type: 'done' };
  }
}

// Mide el time-to-first-token de una petición al stream: ms hasta el primer
// evento `token` (o Infinity si nunca llegó).
async function measureOnce(
  baseUrl: string,
  headers: Record<string, string>
): Promise<number> {
  const startedAt = Date.now();
  const response = await fetch(`${baseUrl}/api/agent/chat/stream`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ message: 'cuéntame algo breve' }),
  });

  if (!response.ok || !response.body) {
    throw new Error(`El stream respondió ${response.status}`);
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      let index: number;
      while ((index = buffer.indexOf('\n\n')) !== -1) {
        const block = buffer.slice(0, index);
        buffer = buffer.slice(index + 2);
        if (block.includes('event: token')) {
          return Date.now() - startedAt;
        }
      }
    }
  } finally {
    void reader.cancel().catch(() => undefined);
  }
  return Infinity;
}

// Percentil p de una lista ordenada (nearest-rank).
function percentile(sorted: number[], p: number): number {
  const index = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return sorted[Math.max(0, index)];
}

function authHeaders(): Record<string, string> {
  if (process.env.AGENT_BENCHMARK_URL) {
    // Modo real: credenciales del backend en marcha.
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (process.env.AGENT_BENCHMARK_API_KEY) {
      headers['x-api-key'] = process.env.AGENT_BENCHMARK_API_KEY;
    }
    if (process.env.AGENT_BENCHMARK_TOKEN) {
      headers.Authorization = `Bearer ${process.env.AGENT_BENCHMARK_TOKEN}`;
    }
    return headers;
  }
  // Modo mock: JWT firmado con el secret del proceso.
  const token = jwt.sign({ id: USER_ID, email: 'benchmark@test.local' }, config.jwt.accessTokenSecret);
  return { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` };
}

async function main(): Promise<void> {
  let baseUrl = process.env.AGENT_BENCHMARK_URL ?? '';
  let closeServer: (() => Promise<void>) | undefined;

  if (!baseUrl) {
    // Modo mock: servidor efímero con dependencias simuladas.
    await db.conectar();
    const { ejecutar } = require('../src/config/db') as DbModule;
    await ejecutar(`CREATE TABLE IF NOT EXISTS agent_sessions (
        id VARCHAR(36) PRIMARY KEY,
        user_id VARCHAR(36) NOT NULL,
        summary TEXT,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )`);
    await ejecutar(`CREATE TABLE IF NOT EXISTS agent_messages (
        id VARCHAR(36) PRIMARY KEY,
        session_id VARCHAR(36) NOT NULL,
        role VARCHAR(20) NOT NULL,
        content TEXT,
        tool_calls TEXT,
        tool_call_id VARCHAR(100),
        name VARCHAR(100),
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )`);

    const provider = new BenchmarkProvider();
    const router = new ModelRouter({
      providers: { benchmark: provider as never },
      primary: 'benchmark',
      fallbacks: [],
      requestTimeoutMs: 10000,
    });

    const app = express();
    app.use(express.json());
    app.use('/api/agent', createAgentRouter({ router }));
    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    const port = typeof address === 'object' && address !== null ? address.port : 0;
    baseUrl = `http://127.0.0.1:${port}`;
    closeServer = () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
      });
  }

  console.log(
    `\nBenchmark de streaming (${REQUESTS} peticiones) contra ${baseUrl}` +
      `${process.env.AGENT_BENCHMARK_URL ? ' (backend real)' : ' (mock)'}`
  );

  const headers = authHeaders();
  const samples: number[] = [];
  for (let i = 0; i < REQUESTS; i++) {
    try {
      const ttft = await measureOnce(baseUrl, headers);
      samples.push(ttft);
      console.log(`  #${i + 1}: ${ttft === Infinity ? 'sin token' : `${ttft} ms`}`);
    } catch (error) {
      console.error(`  #${i + 1}: ERROR ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  if (samples.length > 0) {
    const sorted = [...samples].sort((a, b) => a - b);
    const valid = sorted.filter((value) => value !== Infinity);
    console.log('\nTime-to-first-token (primer evento token):');
    console.log(`  p50: ${percentile(sorted, 50)} ms`);
    console.log(`  p95: ${percentile(sorted, 95)} ms`);
    console.log(`  max: ${sorted[sorted.length - 1]} ms`);
    console.log(`  muestras válidas: ${valid.length}/${REQUESTS}`);
    // AC HU-03: el primer token debe llegar en < 2 s (p50 local).
    if (valid.length > 0 && percentile(sorted, 50) < 2000) {
      console.log('  ✓ p50 < 2000 ms (AC HU-03)');
    } else {
      console.log('  ✗ p50 >= 2000 ms (revisar proveedor/red)');
    }
  }

  if (closeServer) await closeServer();
}

main()
  .catch((error) => {
    console.error('Error fatal en el benchmark:', error);
    process.exitCode = 1;
  })
  .finally(async () => {
    if (isMockMode) {
      try {
        await db.desconectar();
        if (process.env.DB_FILENAME && fs.existsSync(process.env.DB_FILENAME)) {
          fs.unlinkSync(process.env.DB_FILENAME);
        }
      } catch {
        // La limpieza es best-effort.
      }
    }
  });
