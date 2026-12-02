import { TOOL_SCHEMAS, executeTool } from './toolRegistry.js';

/**
 * JARVIS Core — Modular AI Brain Adapter
 *
 * Isolates all LLM reasoning and function-calling orchestration behind a single
 * interface (`processMessage`) so Express routes never couple directly to any vendor SDK.
 *
 * Reads only portable environment variables:
 *   - process.env.AI_API_KEY
 *   - process.env.DB_URL
 *   - process.env.DB_SERVICE_KEY
 *   - process.env.APP_SECRET
 */

export function getBrainStatus() {
  return {
    mode: 'stubbed',
    apiKeyConfigured: Boolean(process.env.AI_API_KEY && process.env.AI_API_KEY.trim()),
    registeredTools: TOOL_SCHEMAS.map((t) => t.name),
  };
}

function inferMemoryCategory(text) {
  const lower = text.toLowerCase();
  if (/\b(prefer|preference|like|favorite|hate|always use|morning|evening|style)\b/.test(lower)) {
    return 'preferences';
  }
  if (/\b(work|team|project|client|sprint|meeting|deploy|vercel|repo|code|office)\b/.test(lower)) {
    return 'work';
  }
  if (/\b(system|config|api|env|key|server|database|architecture|jarvis)\b/.test(lower)) {
    return 'system';
  }
  if (/\b(my|family|home|birthday|health|gym|doctor|travel|personal)\b/.test(lower)) {
    return 'personal';
  }
  return 'general';
}

function extractMemoryFact(text) {
  const cleaned = text
    .replace(/^(please\s+)?(jarvis[,\s]+)?/i, '')
    .replace(
      /^(remember\s+(that\s+)?|save\s+(a\s+)?memory\s*[:,-]?\s*(that\s+)?|store\s+(fact|memory)\s*[:,-]?\s*|note\s+that\s+|log\s+(this\s+)?fact\s*[:,-]?\s*)/i,
      '',
    )
    .trim();
  if (!cleaned) return text.trim();
  return cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
}

function extractTaskDetails(text) {
  const lower = text.toLowerCase();

  let priority = 'medium';
  if (/\b(high|urgent|critical|asap|p0|p1|important)\b/.test(lower)) {
    priority = 'high';
  } else if (/\b(low|later|someday|minor|p3)\b/.test(lower)) {
    priority = 'low';
  }

  let due_date = null;
  const isoMatch = text.match(/\b(\d{4}-\d{2}-\d{2})\b/);
  if (isoMatch) {
    due_date = isoMatch[1];
  } else if (/\btoday\b/i.test(text)) {
    due_date = new Date().toISOString().slice(0, 10);
  } else if (/\btomorrow\b/i.test(text)) {
    const d = new Date();
    d.setDate(d.getDate() + 1);
    due_date = d.toISOString().slice(0, 10);
  } else if (/\bnext week\b/i.test(text)) {
    const d = new Date();
    d.setDate(d.getDate() + 7);
    due_date = d.toISOString().slice(0, 10);
  } else {
    const byMatch = text.match(/\b(?:by|due|on)\s+([A-Za-z]+\s+\d{1,2}|\d{1,2}\/\d{1,2})\b/i);
    if (byMatch) {
      due_date = byMatch[1];
    }
  }

  let title = text
    .replace(/^(please\s+)?(jarvis[,\s]+)?/i, '')
    .replace(
      /^(create|add|make|schedule|set|log|track)\s+(a\s+)?((high|medium|low|urgent)\s+priority\s+)?(new\s+)?(task|todo|to-do|reminder)(\s+(to|for|:|-))?\s*/i,
      '',
    )
    .replace(/^remind\s+me\s+(to\s+)?/i, '')
    .replace(/\b(with\s+)?(high|medium|low|urgent)\s+priority\b/gi, '')
    .replace(/\b(priority\s*[:=]\s*(high|medium|low))\b/gi, '')
    .replace(/\b(by|due|for|on)\s+(today|tomorrow|next week|\d{4}-\d{2}-\d{2})\b/gi, '')
    .replace(/\s+(today|tomorrow|next week)$/i, '')
    .replace(/\s{2,}/g, ' ')
    .replace(/^[:\-,\s]+|[:\-,\s.]+$/g, '')
    .trim();

  if (!title) {
    title = text.trim().slice(0, 120);
  } else {
    title = title.charAt(0).toUpperCase() + title.slice(1);
  }

  return { title, priority, due_date };
}

/**
 * Simulates an LLM tool-selection step based on user intent.
 * Replace this decision logic with a real model call when wiring an AI provider.
 */
function planStubbedToolCalls(message) {
  const lower = message.toLowerCase();
  const plannedCalls = [];

  const wantsMemory =
    /\b(remember|save\s+memory|store\s+memory|save\s+fact|note\s+that|save\s+preference|my\s+preference\s+is)\b/i.test(
      lower,
    );
  const wantsTask =
    /\b(create\s+(a\s+)?.*task|add\s+(a\s+)?.*task|new\s+task|todo|to-do|remind\s+me|schedule\s+a\s+task|log\s+(a\s+)?task)\b/i.test(
      lower,
    );
  const wantsBriefing =
    /\b(briefing|status\s+report|daily\s+summary|catch\s+me\s+up|what'?s\s+pending|pending\s+tasks|give\s+me\s+(an?\s+)?(update|overview|summary|briefing)|run\s+briefing)\b/i.test(
      lower,
    );

  // Handle compound instructions ("Remember X and create task Y")
  if (wantsMemory && wantsTask) {
    const parts = message.split(/\band\b/i);
    const memSegment = parts.find((p) => /\b(remember|memory|note|preference|fact)\b/i.test(p)) || message;
    const taskSegment = parts.find((p) => /\b(task|todo|remind|schedule)\b/i.test(p)) || message;

    plannedCalls.push({
      name: 'save_memory',
      args: {
        category: inferMemoryCategory(memSegment),
        fact: extractMemoryFact(memSegment),
      },
    });
    plannedCalls.push({
      name: 'create_task',
      args: extractTaskDetails(taskSegment),
    });
  } else {
    if (wantsMemory) {
      plannedCalls.push({
        name: 'save_memory',
        args: {
          category: inferMemoryCategory(message),
          fact: extractMemoryFact(message),
        },
      });
    }
    if (wantsTask) {
      plannedCalls.push({
        name: 'create_task',
        args: extractTaskDetails(message),
      });
    }
  }

  if (wantsBriefing) {
    plannedCalls.push({
      name: 'get_briefing',
      args: {},
    });
  }

  return plannedCalls;
}

/**
 * Main agent execution entry point.
 *
 * @param {string} message - Latest user command or prompt
 * @param {Array<{role: string, content: string}>} history - Prior conversation turns
 */
export async function processMessage(message, history = []) {
  const cleanMessage = String(message ?? '').trim();
  const safeHistory = Array.isArray(history) ? history.slice(-12) : [];

  // TODO: Wire Gemini API (@google/genai) with function calling here
  // Example portable integration pattern:
  //
  // import { GoogleGenAI } from '@google/genai';
  // if (process.env.AI_API_KEY) {
  //   const ai = new GoogleGenAI({ apiKey: process.env.AI_API_KEY });
  //   const response = await ai.models.generateContent({
  //     model: 'gemini-2.5-flash',
  //     contents: [...safeHistory, { role: 'user', parts: [{ text: cleanMessage }] }],
  //     config: {
  //       systemInstruction: 'You are JARVIS Core, a concise personal operations assistant.',
  //       tools: [{ functionDeclarations: TOOL_SCHEMAS }],
  //     },
  //   });
  //   // Inspect response.functionCalls, dispatch via executeTool(call.name, call.args),
  //   // and send tool responses back for final synthesis.
  // }

  const plannedCalls = planStubbedToolCalls(cleanMessage);
  const tool_logs = [];

  for (const call of plannedCalls) {
    const logEntry = await executeTool(call.name, call.args);
    tool_logs.push(logEntry);
  }

  let reply = '';

  if (tool_logs.length > 0) {
    const segments = [];

    for (const log of tool_logs) {
      if (log.status === 'error') {
        segments.push(`Tool "${log.tool}" reported an error: ${log.result.error}`);
        continue;
      }

      if (log.tool === 'save_memory') {
        const mem = log.result.memory;
        segments.push(`Memory archived under "${mem.category}": "${mem.fact}"`);
      } else if (log.tool === 'create_task') {
        const task = log.result.task;
        const duePart = task.due_date ? ` (due ${task.due_date})` : '';
        segments.push(
          `Task logged: "${task.title}" with ${task.priority.toUpperCase()} priority${duePart}.`,
        );
      } else if (log.tool === 'get_briefing') {
        segments.push(log.result.briefingText);
      }
    }

    reply = segments.join('\n\n');
  } else if (/^(hi|hello|hey|status|help|what can you do)/i.test(cleanMessage)) {
    reply = [
      `JARVIS Core online in stubbed adapter mode (${safeHistory.length} prior turn${safeHistory.length === 1 ? '' : 's'} in context).`,
      '',
      'Available tool commands you can test right now:',
      '• Create a task: "Create a high priority task to review Vercel cron config tomorrow"',
      '• Save a memory: "Remember my work preference: async updates before 10am"',
      '• Run a briefing: "Give me my status briefing"',
    ].join('\n');
  } else {
    reply = [
      `Command received: "${cleanMessage}"`,
      '',
      'The brain adapter is currently running in deterministic stub mode (no live LLM wired yet). Include keywords like "remember...", "create task...", or "briefing" to exercise the tool registry, or wire your provider inside server/services/aiBrainService.js.',
    ].join('\n');
  }

  return {
    reply,
    tool_logs,
    timestamp: new Date().toISOString(),
    meta: {
      brain: 'stubbed',
      historyCount: safeHistory.length,
    },
  };
}
