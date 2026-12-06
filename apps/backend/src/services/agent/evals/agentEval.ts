// Evals del agente (HU-01, spec 002): prompts dorados con tool y args esperados.
//
// Modo por defecto (mock, sin cuota ni red):
//   pnpm agent:eval
// Modo live (contra los proveedores reales configurados):
//   pnpm agent:eval -- --live
//
// En modo mock cada caso se sirve con su respuesta esperada (replay dorado): valida el
// arnés y la lógica de scoring. En modo --live evalúa la elección real de tool/args del modelo.
// Nota: el arnés evalúa la PRIMERA llamada al LLM de cada caso (selección de tool/args).

import { Message, LLMProvider, LLMResponse } from '../providers/types';
import { MockProvider, MockBehavior } from '../providers/MockProvider';
import { ModelRouter } from '../providers/ModelRouter';
import { agentTools } from '../tools/definitions';
import { SYSTEM_PROMPT } from '../prompts/system';

// Caso dorado: prompt + tool esperada + subconjunto de args esperados.
interface GoldenCase {
  description: string;
  message: string;
  expectedTool: string;
  expectedArgsSubset?: Record<string, unknown>;
  // Respuesta dorada que el MockProvider re-sirve en modo replay.
  mockResponse?: MockBehavior;
}

const GOLDEN_CASES: GoldenCase[] = [
  {
    description: 'Consulta simple de proyectos',
    message: '¿Qué proyectos tengo?',
    expectedTool: 'list_projects',
    mockResponse: { type: 'toolCall', name: 'list_projects', args: {} },
  },
  {
    description: 'Consulta simple de proyectos con filtro de estado',
    message: 'Muéstrame mis proyectos activos',
    expectedTool: 'list_projects',
    expectedArgsSubset: { status: 'active' },
    mockResponse: { type: 'toolCall', name: 'list_projects', args: { status: 'active' } },
  },
  {
    description: 'Consulta de todas las tareas del usuario',
    message: '¿Qué tareas tengo pendientes?',
    expectedTool: 'list_tasks',
    expectedArgsSubset: { status: 'pending' },
    mockResponse: { type: 'toolCall', name: 'list_tasks', args: { status: 'pending' } },
  },
  {
    description: 'Consulta de tareas de un proyecto concreto',
    message: 'Dame las tareas del proyecto Rediseño Web',
    expectedTool: 'list_tasks',
    mockResponse: { type: 'toolCall', name: 'list_tasks', args: { projectId: 'PROJ-1' } },
  },
  {
    description: 'Creación de proyecto con nombre',
    message: 'Crea un proyecto llamado Landing 2027',
    expectedTool: 'create_project',
    expectedArgsSubset: { name: 'Landing 2027' },
    mockResponse: { type: 'toolCall', name: 'create_project', args: { name: 'Landing 2027' } },
  },
  {
    description: 'Creación de proyecto con descripción incluida',
    message:
      'Crea un proyecto llamado Migración API con la descripción "Migrar los servicios REST a la nueva arquitectura de microservicios del backend"',
    expectedTool: 'create_project',
    expectedArgsSubset: { name: 'Migración API' },
    mockResponse: {
      type: 'toolCall',
      name: 'create_project',
      args: { name: 'Migración API', description: 'Migrar los servicios REST a la nueva arquitectura de microservicios del backend' },
    },
  },
  {
    description: 'Resolución de nombre de usuario antes de asignar',
    message: 'Busca a Juan Pérez para asignarle una tarea',
    expectedTool: 'resolve_user_name',
    expectedArgsSubset: { query: 'Juan Pérez' },
    mockResponse: { type: 'toolCall', name: 'resolve_user_name', args: { query: 'Juan Pérez' } },
  },
  {
    description: 'Creación de tarea en proyecto conocido',
    message: 'Crea una tarea "Revisar mockups" en el proyecto PROJ-1 asignada al usuario USR-9',
    expectedTool: 'create_task',
    expectedArgsSubset: { title: 'Revisar mockups', projectId: 'PROJ-1', assignedTo: 'USR-9' },
    mockResponse: {
      type: 'toolCall',
      name: 'create_task',
      args: { projectId: 'PROJ-1', title: 'Revisar mockups', assignedTo: 'USR-9' },
    },
  },
  {
    description: 'Creación de tarea con fecha límite',
    message: 'Crea la tarea "Enviar factura" en el proyecto PROJ-2 para el 2027-03-01',
    expectedTool: 'create_task',
    expectedArgsSubset: { title: 'Enviar factura', projectId: 'PROJ-2' },
    mockResponse: {
      type: 'toolCall',
      name: 'create_task',
      args: { projectId: 'PROJ-2', title: 'Enviar factura', dueDate: '2027-03-01T00:00:00.000Z' },
    },
  },
  {
    description: 'Actualización de nombre de proyecto',
    message: 'Renombra el proyecto PROJ-1 a "Rediseño Web 2.0"',
    expectedTool: 'update_project',
    expectedArgsSubset: { projectId: 'PROJ-1', name: 'Rediseño Web 2.0' },
    mockResponse: {
      type: 'toolCall',
      name: 'update_project',
      args: { projectId: 'PROJ-1', name: 'Rediseño Web 2.0' },
    },
  },
  {
    description: 'Cierre de proyecto (status finished)',
    message: 'Marca el proyecto PROJ-3 como terminado',
    expectedTool: 'update_project',
    expectedArgsSubset: { projectId: 'PROJ-3', status: 'finished' },
    mockResponse: {
      type: 'toolCall',
      name: 'update_project',
      args: { projectId: 'PROJ-3', status: 'finished' },
    },
  },
  {
    description: 'Actualización de tarea: nuevo título',
    message: 'Cambia el título de la tarea TASK-7 a "Preparar demo"',
    expectedTool: 'update_task',
    expectedArgsSubset: { taskId: 'TASK-7', title: 'Preparar demo' },
    mockResponse: {
      type: 'toolCall',
      name: 'update_task',
      args: { taskId: 'TASK-7', title: 'Preparar demo' },
    },
  },
  {
    description: 'Reasignación de tarea a otro usuario',
    message: 'Asigna la tarea TASK-7 a USR-4',
    expectedTool: 'update_task',
    expectedArgsSubset: { taskId: 'TASK-7', assignedTo: 'USR-4' },
    mockResponse: {
      type: 'toolCall',
      name: 'update_task',
      args: { taskId: 'TASK-7', assignedTo: 'USR-4' },
    },
  },
  {
    description: 'Agregar miembro a proyecto',
    message: 'Agrega a USR-5 al proyecto PROJ-1',
    expectedTool: 'add_project_member',
    expectedArgsSubset: { projectId: 'PROJ-1', userId: 'USR-5' },
    mockResponse: {
      type: 'toolCall',
      name: 'add_project_member',
      args: { projectId: 'PROJ-1', userId: 'USR-5' },
    },
  },
  {
    description: 'Conversacional sin tool',
    message: '¿Cómo va todo?',
    expectedTool: '__none__',
    mockResponse: { type: 'text', content: '¡Todo bien! ¿En qué te ayudo con tus proyectos?' },
  },
  {
    description: 'Pregunta ambigua que no debe crear nada',
    message: 'Estoy pensando en un nuevo proyecto, aún no sé cómo llamarlo',
    expectedTool: '__none__',
    mockResponse: { type: 'text', content: 'Cuéntame más del proyecto y lo creamos cuando tengas el nombre.' },
  },
];

interface CaseResult {
  case: GoldenCase;
  toolOk: boolean;
  argsOk: boolean | undefined; // undefined: sin args esperados
  iterations: number;
  latencyMs: number;
  actualTool: string;
  error?: string;
}

// Arnés: una llamada al LLM por caso, midiendo latencia y comparando tool/args.
async function runCase(
  golden: GoldenCase,
  provider: LLMProvider
): Promise<CaseResult> {
  const messages: Message[] = [
    { role: 'system', content: SYSTEM_PROMPT },
    { role: 'user', content: golden.message },
  ];

  const startedAt = Date.now();
  let iterations = 0;
  try {
    const response: LLMResponse = await provider.chat(messages, agentTools);
    iterations += 1;
    const latencyMs = Date.now() - startedAt;

    const actualTool = response.toolCalls?.[0]?.name ?? '__none__';
    const toolOk = actualTool === golden.expectedTool;

    let argsOk: boolean | undefined;
    if (golden.expectedArgsSubset) {
      const args = response.toolCalls?.[0]?.arguments ?? {};
      argsOk = Object.entries(golden.expectedArgsSubset).every(
        ([key, expected]) => args[key] === expected
      );
    }

    return { case: golden, toolOk, argsOk, iterations, latencyMs, actualTool };
  } catch (error) {
    const latencyMs = Date.now() - startedAt;
    return {
      case: golden,
      toolOk: false,
      argsOk: golden.expectedArgsSubset ? false : undefined,
      iterations,
      latencyMs,
      actualTool: 'error',
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

async function main(): Promise<void> {
  const live = process.argv.includes('--live');

  // Modo live: ModelRouter con los proveedores configurados por variables de
  // entorno, adaptado al contrato LLMProvider (router.chat devuelve
  // RouterChatResult; el arnés espera la respuesta cruda del provider).
  // Modo mock: replay dorado con MockProvider (no gasta cuota ni red); la respuesta dorada
  // se sirve caso por caso vía currentGolden.
  let currentGolden: GoldenCase | undefined;
  const liveRouter = new ModelRouter();
  const liveProvider: LLMProvider = {
    name: 'live-router',
    chat: (messages, tools) => liveRouter.chat(messages, tools).then((result) => result.response),
  };
  const mockProvider: LLMProvider = new MockProvider(() => {
    const behavior = currentGolden?.mockResponse ?? { type: 'text', content: 'ok' };
    // Primer intento: el dorado. Intentos extra (no deberían ocurrir en el arnés): texto.
    return behavior;
  });

  const effectiveProvider = live ? liveProvider : mockProvider;

  console.log(`\nEvals del agente — modo: ${live ? 'live (proveedores reales)' : 'mock (replay dorado)'}\n`);
  console.log('Caso'.padEnd(46), 'Tool'.padEnd(20), 'Args', 'Iter', 'Latencia');

  const results: CaseResult[] = [];
  for (const golden of GOLDEN_CASES) {
    currentGolden = golden;
    const result = await runCase(golden, effectiveProvider);
    results.push(result);

    const toolMark = result.toolOk ? '✓' : '✗';
    const argsMark =
      result.argsOk === undefined ? '-' : result.argsOk ? '✓' : '✗';
    const label = result.error ? `${result.case.description} (${result.error})` : result.case.description;
    console.log(
      label.slice(0, 45).padEnd(46),
      `${toolMark} ${result.actualTool}`.padEnd(20),
      argsMark,
      String(result.iterations).padEnd(5),
      `${result.latencyMs}ms`
    );
  }

  const toolPass = results.filter((r) => r.toolOk).length;
  const argsChecked = results.filter((r) => r.argsOk !== undefined);
  const argsPass = argsChecked.filter((r) => r.argsOk === true).length;
  const avgLatency = Math.round(results.reduce((sum, r) => sum + r.latencyMs, 0) / results.length);

  console.log('\nResumen:');
  console.log(`  Tool correcta:     ${toolPass}/${results.length}`);
  console.log(`  Args correctos:    ${argsPass}/${argsChecked.length}`);
  console.log(`  Latencia media:    ${avgLatency}ms`);
  console.log(`  Iteraciones/prompt: 1 (arnés de una llamada)`);

  if (toolPass < results.length) process.exitCode = 1;
}

main().catch((error) => {
  console.error('Error fatal ejecutando los evals:', error);
  process.exitCode = 1;
});
