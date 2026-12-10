import fs from 'fs';
import path from 'path';
import crypto from 'crypto';

// Entrada del log por request. El userId nunca se escribe en claro: se guarda su hash.
export interface AgentLogEntry {
  timestamp: string;
  requestId: string;
  userIdHash: string;
  sessionId?: string;
  provider: string;
  model?: string;
  iterations: number;
  toolCalls: string[];
  latencyMs: number;
  // full: loop normal con LLM; fastpath: respuesta determinista sin LLM (HU-04);
  // basic: modo degradado sin cuota (HU-05); error: fallo en la RUTA antes de
  // llegar al servicio (400/404/503/500) — garantiza un log por request (AC HU-01).
  mode: 'full' | 'fastpath' | 'basic' | 'error';
  error?: string;
  // Evento especial (HU-05): 'quota_exceeded' cuando se agota un límite diario.
  event?: string;
  // Alcance del límite agotado (solo con event: 'quota_exceeded').
  scope?: 'user' | 'global';
  // Día (YYYY-MM-DD) en que se agotó la cuota, según AGENT_QUOTA_TIMEZONE.
  quotaDate?: string;
}

// Logger JSONL del agente: una línea por request en logs/agent.jsonl.
// Un fallo al escribir el log nunca rompe la request (se captura en silencio).
export class AgentLogger {
  private readonly filePath: string;

  constructor(filePath?: string) {
    // Raíz del backend: src/services/agent/logging -> ../../../../ (también válido tras compilar a dist).
    this.filePath = filePath ?? path.join(__dirname, '..', '..', '..', '..', 'logs', 'agent.jsonl');
  }

  // sha256 del userId, primeros 16 caracteres hexadecimales.
  static hashUserId(userId: string): string {
    return crypto.createHash('sha256').update(userId).digest('hex').slice(0, 16);
  }

  // Escribe una entrada en logs/agent.jsonl creando el directorio si no existe.
  log(entry: AgentLogEntry): void {
    try {
      const dir = path.dirname(this.filePath);
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }
      fs.appendFileSync(this.filePath, `${JSON.stringify(entry)}\n`, 'utf8');
    } catch {
      // El logging es best-effort: nunca rompe la request.
    }
  }
}
