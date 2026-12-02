import { GoogleGenAI } from '@google/genai';
import { TOOL_SCHEMAS, executeTool } from './toolRegistry.js';
import * as storageService from './storageService.js';

const apiKey = process.env.AI_API_KEY?.trim();
const isLiveBrain = Boolean(apiKey && !apiKey.startsWith('stub'));
const ai = isLiveBrain ? new GoogleGenAI({ apiKey }) : null;

// Fast low-latency model first; 3.8-flash as fallback
const MODEL_CHAIN = ['gemini-3.5-flash-lite', 'gemini-3.8-flash'];

const GEMINI_TOOLS = [
  {
    functionDeclarations: TOOL_SCHEMAS.map((tool) => ({
      name: tool.name,
      description: tool.description,
      parametersJsonSchema: tool.parameters,
    })),
  },
];

async function generateWithFallback(params) {
  let lastError;
  for (const model of MODEL_CHAIN) {
    try {
      const response = await ai.models.generateContent({ ...params, model });
      return { response, activeModel: model };
    } catch (err) {
      lastError = err;
      const msg = String(err?.message || err);
      const isTransient = msg.includes('503') || msg.includes('UNAVAILABLE') || msg.includes('429');
      if (!isTransient) throw err;
    }
  }
  throw lastError;
}

export function getBrainStatus() {
  return {
    mode: isLiveBrain ? MODEL_CHAIN[0] : 'unconfigured',
    apiKeyConfigured: isLiveBrain,
    registeredTools: TOOL_SCHEMAS.map((t) => t.name),
  };
}

export async function processMessage(message, history = []) {
  const cleanMessage = String(message ?? '').trim();
  const safeHistory = Array.isArray(history) ? history.slice(-8) : [];

  if (!ai) {
    throw new Error('AI_API_KEY is missing or still set to a stub value.');
  }

  const recentMemories = await storageService.getMemories().catch(() => []);
  const memoryContext =
    recentMemories.length > 0
      ? recentMemories
          .slice(0, 12)
          .map((m) => `- [${m.category}] ${m.fact}`)
          .join('\n')
      : 'None.';

  const systemInstruction = [
    'You are JARVIS, a crisp, fast personal AI assistant. Keep spoken replies brief (1-2 short sentences, no markdown bullets or asterisks so text-to-speech reads cleanly).',
    `Time: ${new Date().toISOString()}`,
    `Memories:\n${memoryContext}`,
    'Rules: Call save_memory for facts/preferences, create_task for tasks/reminders, get_briefing for summaries.',
  ].join('\n');

  const contents = safeHistory.map((turn) => ({
    role: turn.role === 'assistant' ? 'model' : 'user',
    parts: [{ text: turn.content }],
  }));
  contents.push({ role: 'user', parts: [{ text: cleanMessage }] });

  const tool_logs = [];
  let finalReply = '';
  let usedModel = MODEL_CHAIN[0];

  for (let step = 0; step < 3; step++) {
    const { response, activeModel } = await generateWithFallback({
      contents,
      config: {
        systemInstruction,
        tools: GEMINI_TOOLS,
      },
    });
    usedModel = activeModel;

    const calls = response.functionCalls;
    if (!calls || calls.length === 0) {
      finalReply = response.text?.trim() || 'Done.';
      break;
    }

    const modelContent = response.candidates?.[0]?.content;
    if (modelContent) contents.push(modelContent);

    const responseParts = [];
    for (const call of calls) {
      const logEntry = await executeTool(call.name, call.args || {});
      tool_logs.push(logEntry);
      responseParts.push({
        functionResponse: {
          name: call.name,
          response:
            logEntry.status === 'ok'
              ? logEntry.result
              : { error: logEntry.result?.error || 'Tool failed' },
        },
      });
    }

    // Fast-path: if only save_memory or create_task ran, skip the 2nd Gemini round-trip!
    const allSimpleWrites = calls.every(
      (c) => c.name === 'save_memory' || c.name === 'create_task'
    );
    if (allSimpleWrites && tool_logs.every((l) => l.status === 'ok')) {
      const actions = tool_logs.map((l) =>
        l.tool === 'save_memory'
          ? `Noted: ${l.result?.memory?.fact || 'saved to memory'}.`
          : `Added task: ${l.result?.task?.title || 'task created'}.`
      );
      finalReply = actions.join(' ');
      break;
    }

    contents.push({ role: 'user', parts: responseParts });
  }

  // Always return fresh state so tasks & memories never go out of sync in the HUD
  const state = await storageService.getState().catch(() => null);

  return {
    reply: finalReply || 'Done.',
    tool_logs,
    state,
    timestamp: new Date().toISOString(),
    meta: {
      brain: usedModel,
      historyCount: safeHistory.length,
    },
  };
}
