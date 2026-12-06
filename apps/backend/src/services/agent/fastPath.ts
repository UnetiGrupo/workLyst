import { ToolExecutor } from './tools/ToolExecutor';

// Resultado del fast-path: la respuesta ya formateada y las tools ejecutadas
// (para el log del agente). Nunca consume llamadas al LLM.
export interface FastPathResult {
  reply: string;
  toolCallsUsed: string[];
}

// Dependencias inyectables (para tests). Por defecto usa un ToolExecutor propio;
// AgentService inyecta SU executor para compartir el ToolCache.
export interface FastPathDeps {
  toolExecutor?: Pick<ToolExecutor, 'execute'>;
}

// Executor por defecto para uso independiente (AgentService siempre inyecta el
// suyo, que es singleton, para compartir el caché de tools).
let defaultExecutor: Pick<ToolExecutor, 'execute'> | undefined;

function getExecutor(deps?: FastPathDeps): Pick<ToolExecutor, 'execute'> {
  if (deps?.toolExecutor) return deps.toolExecutor;
  if (!defaultExecutor) defaultExecutor = new ToolExecutor();
  return defaultExecutor;
}

// Verbos de acción: si el mensaje contiene alguno, la intención es de escritura
// y SIEMPRE va al LLM (el fast-path solo cubre consultas de lectura).
const ACTION_VERBS =
  /\b(crea\w*|mejora\w*|asigna\w*|actualiza\w*|agrega\w*|anade\w*|anademe\w*|elimina\w*|borra\w*|modifica\w*|renombra\w*|edita\w*|completa\w*|termina\w*|marca\w*|cancela\w*|mueve\w*|mover\w*|reordena\w*|cierra\w*|cerrar\w*|archiva\w*)\b/;

// Anclas de consulta: palabras que indican intención de lectura junto al keyword.
const QUERY_ANCHOR =
  /\b(mis|mios|tengo|cuales|cual|que|dime|muestra|muestrame|lista|listame|ensename|ver|revisa|consulta|hay|existe)\b/;

const PROJECT_KEYWORD = /\bproyectos?\b/;
const TASK_KEYWORD = /\btareas?\b/;
// "tareas del proyecto X": el nombre va justo después de "del proyecto".
const TASKS_OF_PROJECT = /\btareas?\s+del\s+(?:proyecto|p)\s+(.+)$/;

// Mensajes que SON solo el keyword (sin ancla): "proyectos", "mis tareas", etc.
const BARE_PATTERNS = [
  /^(los |mis |todos los |lista de )?proyectos?$/,
  /^(mis )?tareas$/,
  /^(mis )?tareas pendientes$/,
];

// Normaliza el mensaje: minúsculas, sin acentos, sin puntuación, espacios colapsados.
function normalize(message: string): string {
  return message
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[¿?¡!.,;:()"'`—–]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

// Detecta el filtro de estado de tareas mencionado en el mensaje (opcional).
function detectTaskStatus(normalized: string): string | undefined {
  if (/\bpendientes?\b/.test(normalized)) return 'pending';
  if (/\ben curso\b|\ben progreso\b/.test(normalized)) return 'in_progress';
  if (/\b(completadas?|completados?|terminadas?|terminados?|hechas?|finalizadas?|listas?)\b/.test(normalized)) {
    return 'completed';
  }
  return undefined;
}

// La detección es CONSERVADORA: si el mensaje podría ser ambiguo o un follow-up
// (contexto previo), no hay fast-path y el mensaje va al LLM.
function isProjectsQuery(normalized: string): boolean {
  if (!PROJECT_KEYWORD.test(normalized)) return false;
  return QUERY_ANCHOR.test(normalized) || BARE_PATTERNS[0].test(normalized);
}

function isTasksQuery(normalized: string): boolean {
  if (!TASK_KEYWORD.test(normalized)) return false;
  if (TASKS_OF_PROJECT.test(normalized)) return true;
  return QUERY_ANCHOR.test(normalized) || BARE_PATTERNS[1].test(normalized) || BARE_PATTERNS[2].test(normalized);
}

// Extrae el nombre del proyecto de "tareas del proyecto X" (sin palabras de estado).
function extractProjectName(normalized: string): string | null {
  const match = normalized.match(TASKS_OF_PROJECT);
  if (!match) return null;
  const name = match[1]
    .replace(/\b(pendientes?|en curso|en progreso|completadas?|completados?|terminadas?|terminados?|hechas?|finalizadas?|listas?)\b/g, '')
    .replace(/\b(todas?|todos|las|los|que|tengo|mismo)\b/g, '')
    .trim();
  return name.length > 0 ? name : null;
}

// Une elementos en español: "A", "A y B", "A, B y C".
function joinSpanish(items: string[]): string {
  if (items.length === 0) return '';
  if (items.length === 1) return items[0];
  return `${items.slice(0, -1).join(', ')} y ${items[items.length - 1]}`;
}

function plural(n: number, singular: string, pluralWord: string): string {
  return `${n} ${n === 1 ? singular : pluralWord}`;
}

// Plantilla en español para la lista de proyectos.
function formatProjectsReply(projects: any[]): string {
  if (!Array.isArray(projects) || projects.length === 0) {
    return 'No tienes proyectos todavía. Puedes pedirme crear uno, por ejemplo: "crea un proyecto llamado X".';
  }
  const active = projects.filter((p) => p.status === 'active');
  const finished = projects.filter((p) => p.status !== 'active');
  const counts: string[] = [];
  if (active.length > 0) counts.push(plural(active.length, 'proyecto activo', 'proyectos activos'));
  if (finished.length > 0) counts.push(plural(finished.length, 'proyecto finalizado', 'proyectos finalizados'));
  const names = joinSpanish(projects.map((p) => `"${p.name}"`));
  return `Tienes ${joinSpanish(counts)}: ${names}.`;
}

// Plantilla en español para la lista de tareas.
function formatTasksReply(tasks: any[], status?: string): string {
  if (!Array.isArray(tasks) || tasks.length === 0) {
    const suffix = status && status !== 'all' ? ' con ese estado' : '';
    return `No tienes tareas${suffix}.`;
  }
  const label =
    status === 'pending'
      ? plural(tasks.length, 'tarea pendiente', 'tareas pendientes')
      : status === 'in_progress'
        ? plural(tasks.length, 'tarea en progreso', 'tareas en progreso')
        : status === 'completed'
          ? plural(tasks.length, 'tarea completada', 'tareas completadas')
          : plural(tasks.length, 'tarea', 'tareas');
  const lines = tasks.map(
    (t) => `• "${t.title}"${t.project_name ? ` (${t.project_name})` : ''}`
  );
  return `Tienes ${label}:\n${lines.join('\n')}`;
}

// Resuelve el nombre de proyecto de "tareas del proyecto X" contra la lista
// real del usuario. Solo si hay EXACTAMENTE un match hay fast-path; con 0 o
// varios el mensaje es ambiguo y va al LLM. Devuelve id y nombre real (con su
// capitalización original) para la plantilla.
async function resolveProject(
  executor: Pick<ToolExecutor, 'execute'>,
  userId: string,
  projectName: string
): Promise<{ id: string; name: string } | null> {
  const projects = (await executor.execute('list_projects', {}, userId)) as any[];
  if (!Array.isArray(projects)) return null;
  const matches = projects.filter(
    (p) => p.name.toLowerCase() === projectName.toLowerCase()
  );
  return matches.length === 1 ? { id: matches[0].id, name: matches[0].name } : null;
}

// Fast-path determinista (HU-04, spec 002): responde consultas de lectura simples
// con DB + plantilla, SIN llamar al LLM. Devuelve null si el mensaje no aplica
// (tiene verbo de acción, es ambiguo o es un follow-up): en ese caso el agente
// sigue el flujo normal con el LLM.
export async function tryFastPath(
  userId: string,
  message: string,
  deps?: FastPathDeps
): Promise<FastPathResult | null> {
  const normalized = normalize(message);
  if (!normalized) return null;

  // Regla dura: con verbo de acción SIEMPRE va al LLM.
  if (ACTION_VERBS.test(normalized)) return null;

  const executor = getExecutor(deps);

  try {
    if (isProjectsQuery(normalized)) {
      const projects = (await executor.execute('list_projects', {}, userId)) as any[];
      // Guardia: si la tool no devuelve una lista (executor mock/inesperado),
      // el fast-path cede al LLM en lugar de responder con datos vacíos.
      if (!Array.isArray(projects)) return null;
      return { reply: formatProjectsReply(projects), toolCallsUsed: ['list_projects'] };
    }

    if (isTasksQuery(normalized)) {
      const status = detectTaskStatus(normalized);
      const projectName = extractProjectName(normalized);

      let projectId: string | undefined;
      // Nombre real del proyecto (capitalización original) para la plantilla:
      // list_tasks filtrado por projectId no anota project_name en las tareas,
      // y la respuesta debe mencionar de qué proyecto son (AC HU-04).
      let resolvedProjectName: string | undefined;
      if (projectName !== null) {
        const resolved = await resolveProject(executor, userId, projectName);
        if (resolved === null) return null; // 0 o varios candidatos: va al LLM
        projectId = resolved.id;
        resolvedProjectName = resolved.name;
      }

      const tasks = (await executor.execute(
        'list_tasks',
        { projectId, status: status ?? 'all' },
        userId
      )) as any[];
      if (!Array.isArray(tasks)) return null; // idem: cede al LLM
      const tasksWithProject = resolvedProjectName
        ? tasks.map((t) => ({ ...t, project_name: resolvedProjectName }))
        : tasks;
      return { reply: formatTasksReply(tasksWithProject, status), toolCallsUsed: ['list_tasks'] };
    }
  } catch (error) {
    // Un fallo del fast-path (p. ej. BD) no debe romper la petición: cae al LLM.
    console.error('Error en el fast-path del agente, se deriva al LLM:', error);
    return null;
  }

  return null;
}
