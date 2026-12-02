import { GoogleGenAI } from '@google/genai';
import { TOOL_SCHEMAS, executeTool } from './toolRegistry.js';
import * as storageService from './storageService.js';

const apiKey = process.env.AI_API_KEY?.trim();
const isLiveBrain = Boolean(apiKey && !apiKey.startsWith('stub'));
const ai = isLiveBrain ? new GoogleGenAI({ apiKey }) : null;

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

// Lightweight 60s cache so casual greetings don't trigger redundant Supabase reads
let memoryCache = { expiresAt: 0, items: [] };

async function getCachedMemories(forceRefresh = false) {
  const now = Date.now();
  if (!forceRefresh && memoryCache.expiresAt > now && memoryCache.items.length > 0) {
    return memoryCache.items;
  }
  const items = await storageService.getMemories().catch(() => []);
  memoryCache = { expiresAt: now + 60_000, items };
  return items;
}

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

  const allMemories = await getCachedMemories();
  const systemMemories = allMemories
    .filter((m) => m.category === 'system')
    .map((m) => m.fact)
    .join('\n');
  const userMemories = allMemories
    .filter((m) => m.category !== 'system')
    .slice(0, 12)
    .map((m) => `- [${m.category}] ${m.fact}`)
    .join('\n');

  const systemInstruction = [
    systemMemories ||
      'You are JARVIS—calm, sharp, dryly witty, and concise. Keep replies to 1-3 short plain-text sentences without markdown symbols.',
    `Current IST time: ${new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })}`,
    userMemories ? `Known User Context:\n${userMemories}` : '',
    '',
    'Behavior Rules:',
    '- For greetings ("good morning", "hey"), casual conversation, or general Q&A, reply naturally in character WITHOUT calling any tools or touching the database.',
    '- ONLY call save_memory when the user explicitly asks you to remember/save a personal fact or preference.',
    '- ONLY call create_task when the user explicitly asks to add a task, reminder, or to-do.',
    '- ONLY call get_briefing when the user asks for their briefing, schedule, or pending tasks.',
    '- Never use asterisks, bullet lists, or markdown formatting so text-to-speech reads smoothly.',
  ]
    .filter(Boolean)
    .join('\n');

  const contents = safeHistory.map((turn) => ({
    role: turn.role === 'assistant' ? 'model' : 'user',
    parts: [{ text: turn.content }],
  }));
  contents.push({ role: 'user', parts: [{ text: cleanMessage }] });

  const tool_logs = [];
  let finalReply = '';
  let usedModel = MODEL_CHAIN[0];
  let mutatedDatabase = false;

  for (let step = 0; step < 3; step++) {
    const { response, activeModel } = await generateWithFallback({
      contents,
      config: {
        systemInstruction,
        tools: GEMINI_TOOLS,
        temperature: 0.5,
      },
    });
    usedModel = activeModel;

    const calls = response.functionCalls;
    if (!calls || calls.length === 0) {
      finalReply = response.text?.trim() || 'At your service.';
      break;
    }

    const modelContent = response.candidates?.[0]?.content;
    if (modelContent) contents.push(modelContent);

    const responseParts = [];
    for (const call of calls) {
      const logEntry = await executeTool(call.name, call.args || {});
      tool_logs.push(logEntry);
      if (call.name === 'save_memory' || call.name === 'create_task') {
        mutatedDatabase = true;
      }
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

    if (mutatedDatabase) {
      await getCachedMemories(true);
    }

    contents.push({ role: 'user', parts: responseParts });
  }

  // Only fetch full state when a tool ran, saving DB round-trips during casual chat
  const state = tool_logs.length > 0 ? await storageService.getState().catch(() => null) : null;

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
