import * as storageService from './storageService.js';

/**
 * JARVIS Core — Tool Registry
 *
 * Defines vendor-neutral JSON tool declarations (compatible with Gemini / OpenAI function calling)
 * alongside validated server-side handlers backed by storageService.js.
 */

export const TOOL_SCHEMAS = [
  {
    name: 'save_memory',
    description:
      'Persist a durable user preference, personal fact, or operational note into JARVIS memory storage.',
    parameters: {
      type: 'object',
      properties: {
        category: {
          type: 'string',
          enum: ['preferences', 'work', 'personal', 'system', 'general'],
          description: 'Logical memory bucket for organizing saved facts.',
        },
        fact: {
          type: 'string',
          description: 'Concise factual statement to remember for future sessions.',
        },
      },
      required: ['category', 'fact'],
    },
  },
  {
    name: 'create_task',
    description:
      'Create an actionable task with a title, priority level, and optional target due date.',
    parameters: {
      type: 'object',
      properties: {
        title: {
          type: 'string',
          description: 'Short, actionable description of the task.',
        },
        priority: {
          type: 'string',
          enum: ['high', 'medium', 'low'],
          description: 'Execution urgency of the task.',
        },
        due_date: {
          type: 'string',
          description: 'Optional ISO date (YYYY-MM-DD) or natural due label.',
        },
      },
      required: ['title', 'priority'],
    },
  },
  {
    name: 'get_briefing',
    description:
      'Compile a proactive operational briefing from current pending tasks and recent stored memories.',
    parameters: {
      type: 'object',
      properties: {},
      required: [],
    },
  },
];

export const TOOL_HANDLERS = {
  async save_memory(args = {}) {
    const category = typeof args.category === 'string' && args.category.trim() ? args.category : 'general';
    const fact = typeof args.fact === 'string' ? args.fact.trim() : '';
    if (!fact) {
      throw new Error('save_memory requires a non-empty fact string.');
    }
    const saved = await storageService.addMemory({ category, fact });
    return {
      saved: true,
      memory: saved,
    };
  },

  async create_task(args = {}) {
    const title = typeof args.title === 'string' ? args.title.trim() : '';
    const priority = typeof args.priority === 'string' ? args.priority.trim().toLowerCase() : 'medium';
    const due_date = typeof args.due_date === 'string' && args.due_date.trim() ? args.due_date.trim() : null;
    if (!title) {
      throw new Error('create_task requires a non-empty title.');
    }
    const created = await storageService.addTask({ title, priority, due_date });
    return {
      created: true,
      task: created,
    };
  },

  async get_briefing() {
    const state = await storageService.getState();
    const pendingTasks = state.tasks.filter((t) => t.status !== 'completed');
    const priorityWeight = { high: 0, medium: 1, low: 2 };
    const sortedPending = [...pendingTasks].sort(
      (a, b) => (priorityWeight[a.priority] ?? 3) - (priorityWeight[b.priority] ?? 3),
    );
    const highPriority = sortedPending.filter((t) => t.priority === 'high');
    const recentMemories = state.memories.slice(0, 5);

    const lines = [];
    lines.push(
      `Operational Briefing — ${pendingTasks.length} pending task${pendingTasks.length === 1 ? '' : 's'} (${highPriority.length} high priority) and ${state.memories.length} stored memor${state.memories.length === 1 ? 'y' : 'ies'}.`,
    );

    if (sortedPending.length > 0) {
      lines.push('');
      lines.push('Priority Queue:');
      sortedPending.slice(0, 5).forEach((task, idx) => {
        const dueText = task.due_date ? ` · due ${task.due_date}` : '';
        lines.push(`${idx + 1}. [${task.priority.toUpperCase()}] ${task.title}${dueText}`);
      });
    } else {
      lines.push('');
      lines.push('Priority Queue: All clear — no pending tasks.');
    }

    if (recentMemories.length > 0) {
      lines.push('');
      lines.push('Active Context Memories:');
      recentMemories.slice(0, 3).forEach((mem) => {
        lines.push(`- (${mem.category}) ${mem.fact}`);
      });
    }

    return {
      generatedAt: new Date().toISOString(),
      pendingCount: pendingTasks.length,
      highPriorityCount: highPriority.length,
      memoryCount: state.memories.length,
      pendingTasks: sortedPending,
      recentMemories,
      briefingText: lines.join('\n'),
    };
  },
};

export async function executeTool(toolName, args = {}) {
  const startedAt = Date.now();
  const handler = TOOL_HANDLERS[toolName];

  if (!handler) {
    return {
      id: `log_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      tool: String(toolName),
      args,
      status: 'error',
      result: { error: `Unknown tool "${toolName}"` },
      duration_ms: Date.now() - startedAt,
      timestamp: new Date().toISOString(),
    };
  }

  try {
    const result = await handler(args);
    return {
      id: `log_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      tool: toolName,
      args,
      status: 'ok',
      result,
      duration_ms: Math.max(1, Date.now() - startedAt),
      timestamp: new Date().toISOString(),
    };
  } catch (err) {
    return {
      id: `log_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      tool: toolName,
      args,
      status: 'error',
      result: { error: err instanceof Error ? err.message : 'Tool execution failed.' },
      duration_ms: Math.max(1, Date.now() - startedAt),
      timestamp: new Date().toISOString(),
    };
  }
}
