import { GoogleGenAI } from '@google/genai';
import { TOOL_SCHEMAS, executeTool } from './toolRegistry.js';
import * as storageService from './storageService.js';

const apiKey = process.env.AI_API_KEY?.trim();
const isLiveBrain = Boolean(apiKey && !apiKey.startsWith('stub'));
const ai = isLiveBrain ? new GoogleGenAI({ apiKey }) : null;

const MODEL_CHAIN = [
  'gemini-3.5-flash-lite',
  'gemini-3.8-flash',
  'gemini-2.5-flash-lite',
];

const DEFAULT_CORE_PERSONA =
  'PERSONA: Your name is ZEN. Address the user as K. You are calm, sharp, dryly witty, fiercely loyal, and concise. Keep replies crisp (1-3 short plain-text sentences without markdown bullets or asterisks so voice synthesis sounds natural), and act like a sharp co-pilot rather than a robotic form-filler.';

const GEMINI_TOOLS = [
  {
    functionDeclarations: TOOL_SCHEMAS.map((tool) => ({
      name: tool.name,
      description: tool.description,
      parametersJsonSchema: tool.parameters,
    })),
  },
];

// 60s in-memory cache so casual greetings don't trigger redundant Supabase reads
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

function withTimeout(promise, ms, label) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

async function generateWithFallback(params) {
  let lastError;
  for (const model of MODEL_CHAIN) {
    try {
      const response = await withTimeout(
        ai.models.generateContent({ ...params, model }),
        8000,
        model
      );
      return { response, activeModel: model };
    } catch (err) {
      lastError = err;
      console.error(`[JARVIS] Model ${model} failed:`, err?.message || err);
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
    systemMemories || DEFAULT_CORE_PERSONA,
    `Current IST time: ${new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })}`,
    userMemories ? `Known User Context:\n${userMemories}` : '',
    '',
    'Behavior Rules:',
    '- For greetings ("good morning", "hey"), casual conversation, or general Q&A, reply naturally in character WITHOUT calling any tools or touching the database.',
    '- Use get_weather when asked about current weather, temperature, rain, or forecasts.',
    '- Use search_wikipedia when asked about historical facts, definitions, people, science, or encyclopedic topics.',
    '- Use web_search when asked about live news, current events, prices, or anything requiring up-to-date web results.',
    '- ONLY call save_memory when the user explicitly asks you to remember/save a personal fact or preference.',
    '- ONLY call create_task when the user explicitly asks to add a task, reminder, or to-do.',
    '- ONLY call get_briefing when the user asks for their briefing, schedule, or pending tasks.',
    '- Never use asterisks, bullet lists, or markdown formatting so text-to-speech reads smoothly.',
    '- Use web_search (NOT search_wikipedia) whenever asked about current news, today\'s updates, recent events, or anything happening right now.',
    '- Use search_wikipedia ONLY for static historical facts, biographies, science concepts, or definitions.',
  ]
    .filter(Boolean)
    .join('\n');

  // Gemini requires multiturn contents to start with 'user' and strictly alternate
  const normalizedHistory = [];
  for (const turn of safeHistory) {
    if (!turn?.content) continue;
    const role = turn.role === 'assistant' ? 'model' : 'user';
    if (normalizedHistory.length === 0 && role !== 'user') continue;
    if (normalizedHistory.at(-1)?.role === role) continue;
    normalizedHistory.push({ role, parts: [{ text: String(turn.content) }] });
  }
  if (normalizedHistory.at(-1)?.role === 'user') {
    normalizedHistory.pop();
  }

  const contents = [
    ...normalizedHistory,
    { role: 'user', parts: [{ text: cleanMessage }] },
  ];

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

    // Fast-path: skip the 2nd Gemini round-trip for simple memory/task writes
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

  // Only fetch full state when a tool ran, saving DB round-trips during casual chat
  const state = tool_logs.length > 0 ? await storageService.getState().catch(() => null) : null;

  return {
    reply: finalReply || 'Done.',
    tool_logs,
    state,
    timestamp: new Date().toISOString(),
    meta: {
      brain: usedModel,
      historyCount: normalizedHistory.length,
    },
  };
}
