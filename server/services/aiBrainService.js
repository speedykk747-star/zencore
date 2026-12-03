import { GoogleGenAI } from '@google/genai';
import { TOOL_SCHEMAS, executeTool } from './toolRegistry.js';

const GEMINI_DEFAULT_MODEL = process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite';
const GROQ_DEFAULT_MODEL = process.env.GROQ_MODEL || 'openai/gpt-oss-120b';

// Ephemeral warm-instance cooldowns (safe on serverless cold starts)
const keyCooldowns = new Map();

function parseKeyPool(multiEnvVar, singleFallbackVar) {
  const combined = [multiEnvVar || '', singleFallbackVar || ''].join(',');
  const seen = new Set();
  const keys = [];
  for (const raw of combined.split(',')) {
    const trimmed = raw.trim();
    if (trimmed && !seen.has(trimmed)) {
      seen.add(trimmed);
      keys.push(trimmed);
    }
  }
  return keys;
}

function getKeyPools() {
  return {
    gemini: parseKeyPool(process.env.GEMINI_KEYS, process.env.AI_API_KEY),
    groq: parseKeyPool(process.env.GROQ_KEYS, process.env.GROQ_API_KEY),
  };
}

function fisherYatesShuffle(arr) {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function isKeyCooledDown(key) {
  const until = keyCooldowns.get(key);
  if (!until) return true;
  if (Date.now() > until) {
    keyCooldowns.delete(key);
    return true;
  }
  return false;
}

function markKeyCooldown(key, ms = 45_000) {
  keyCooldowns.set(key, Date.now() + ms);
}

function buildSystemInstruction(state) {
  const nowIst = new Date().toLocaleString('en-IN', {
    timeZone: 'Asia/Kolkata',
    dateStyle: 'full',
    timeStyle: 'short',
  });

  const activeMemories = (state?.memories || [])
    .filter((m) => m.category !== 'system')
    .slice(0, 8)
    .map((m) => `- [${m.category}] ${m.fact}`)
    .join('\n');

  const pendingTasks = (state?.tasks || [])
    .filter((t) => t.status !== 'completed')
    .slice(0, 6)
    .map((t) => `- (${t.id}) [${t.priority}] ${t.title}`)
    .join('\n');

  return [
    'You are ZEN, a sharp, ultra-fast, loyal personal AI assistant built for K.',
    `Current local time in Chennai, India: ${nowIst} IST.`,
    'Behavior Rules:',
    '- Reply concisely, directly, and naturally in plain spoken text—never use markdown asterisks, bullet symbols, or code blocks unless explicitly asked so voice synthesis reads smoothly.',
    '- Use get_weather when asked about current weather, temperature, rain, or forecasts.',
    '- Use web_search (NOT search_wikipedia) whenever asked about current news, live headlines, recent events, or anything happening right now.',
    '- Use search_wikipedia ONLY for static historical facts, biographies, science concepts, or definitions.',
    '- ONLY call save_memory when explicitly asked to remember or save a personal fact.',
    '- ONLY call create_task when explicitly asked to add a task, reminder, or to-do.',
    '- ONLY call complete_task when explicitly asked to mark a task done.',
    '- ONLY call get_briefing when asked for a status briefing, schedule, or pending tasks.',
    activeMemories ? `\nStored Memories:\n${activeMemories}` : '',
    pendingTasks ? `\nPending Tasks:\n${pendingTasks}` : '',
  ]
    .filter(Boolean)
    .join('\n');
}

function classifyQueryIntent(userMessage) {
  const msg = String(userMessage || '').toLowerCase();
  if (/\b(use groq|test groq|via groq|with groq)\b/.test(msg)) return 'force-groq';
  if (/\b(use gemini|test gemini|via gemini|with gemini)\b/.test(msg)) return 'force-gemini';

  const needsLiveOrStateTool =
    /\b(weather|temperature|rain|forecast|news|headlines|happening|latest|today|wiki|wikipedia|who is|what is|define|remember|save|memory|task|todo|to-do|remind|briefing|schedule|complete|done)\b/.test(
      msg
    );

  return needsLiveOrStateTool ? 'tool-heavy' : 'fast-chat';
}

function buildCandidateQueue(intent, pools) {
  const makeEntries = (provider, keys, model) => {
    const indexed = keys.map((key, idx) => ({
      provider,
      key,
      slot: idx + 1,
      model,
    }));
    const healthy = fisherYatesShuffle(indexed.filter((e) => isKeyCooledDown(e.key)));
    const cooled = fisherYatesShuffle(indexed.filter((e) => !isKeyCooledDown(e.key)));
    return [...healthy, ...cooled];
  };

  const geminiEntries = makeEntries('gemini', pools.gemini, GEMINI_DEFAULT_MODEL);
  const groqEntries = makeEntries('groq', pools.groq, GROQ_DEFAULT_MODEL);

  if (intent === 'force-groq') return [...groqEntries, ...geminiEntries];
  if (intent === 'force-gemini') return [...geminiEntries, ...groqEntries];
  // Fast conversational queries hit Groq LPU first; tool-heavy God's Eye queries hit Gemini first
  if (intent === 'fast-chat' && groqEntries.length > 0) {
    return [...groqEntries, ...geminiEntries];
  }
  return [...geminiEntries, ...groqEntries];
}

// Execute full turn + tool loop on Gemini
async function runGeminiTurn({ apiKey, model, systemInstruction, history, userMessage, toolLogs }) {
  const ai = new GoogleGenAI({ apiKey });

  const contents = [
    ...(Array.isArray(history) ? history : []).map((h) => ({
      role: h.role === 'assistant' ? 'model' : 'user',
      parts: [{ text: String(h.content || '') }],
    })),
    { role: 'user', parts: [{ text: userMessage }] },
  ];

  const tools = [
    {
      functionDeclarations: TOOL_SCHEMAS.map((t) => ({
        name: t.name,
        description: t.description,
        parameters: t.parameters,
      })),
    },
  ];

  for (let step = 0; step < 4; step++) {
    const response = await ai.models.generateContent({
      model,
      contents,
      config: {
        systemInstruction,
        tools,
        temperature: 0.6,
      },
    });

    const candidateContent = response.candidates?.[0]?.content;
    const parts = candidateContent?.parts || [];
    const fnCalls = parts.filter((p) => p.functionCall).map((p) => p.functionCall);

    if (fnCalls.length === 0) {
      const text = (response.text || '').trim();
      if (!text) throw new Error('Gemini returned empty response');
      return text;
    }

    contents.push(candidateContent);
    const fnResponses = [];

    for (const call of fnCalls) {
      const log = await executeTool(call.name, call.args || {});
      toolLogs.push(log);
      fnResponses.push({
        functionResponse: {
          name: call.name,
          response: log.result,
        },
      });
    }

    contents.push({ role: 'user', parts: fnResponses });
  }

  throw new Error('Gemini exceeded maximum tool-call steps');
}

// Execute full turn + OpenAI-compatible tool loop on Groq
async function runGroqTurn({ apiKey, model, systemInstruction, history, userMessage, toolLogs }) {
  const messages = [
    { role: 'system', content: systemInstruction },
    ...(Array.isArray(history) ? history : []).map((h) => ({
      role: h.role === 'assistant' ? 'assistant' : 'user',
      content: String(h.content || ''),
    })),
    { role: 'user', content: userMessage },
  ];

  const tools = TOOL_SCHEMAS.map((t) => ({
    type: 'function',
    function: {
      name: t.name,
      description: t.description,
      parameters: t.parameters,
    },
  }));

  for (let step = 0; step < 4; step++) {
    const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model,
        messages,
        tools,
        tool_choice: 'auto',
        temperature: 0.6,
        max_tokens: 700,
      }),
      signal: AbortSignal.timeout(8000),
    });

    if (!res.ok) {
      const errBody = await res.text().catch(() => '');
      const err = new Error(`Groq HTTP ${res.status}: ${errBody.slice(0, 180)}`);
      err.status = res.status;
      throw err;
    }

    const data = await res.json();
    const choiceMsg = data.choices?.[0]?.message;
    if (!choiceMsg) throw new Error('Groq returned no message choice');

    const toolCalls = choiceMsg.tool_calls || [];
    if (toolCalls.length === 0) {
      const text = (choiceMsg.content || '').trim();
      if (!text) throw new Error('Groq returned empty text');
      return text;
    }

    messages.push(choiceMsg);

    for (const tc of toolCalls) {
      const fnName = tc.function?.name;
      let parsedArgs = {};
      try {
        parsedArgs = tc.function?.arguments ? JSON.parse(tc.function.arguments) : {};
      } catch {
        parsedArgs = {};
      }

      const log = await executeTool(fnName, parsedArgs);
      toolLogs.push(log);

      messages.push({
        role: 'tool',
        tool_call_id: tc.id,
        content: JSON.stringify(log.result),
      });
    }
  }

  throw new Error('Groq exceeded maximum tool-call steps');
}

export async function processAgentTurn({ message, history = [], state = {} }) {
  const cleanMessage = String(message || '').trim();
  const pools = getKeyPools();
  const intent = classifyQueryIntent(cleanMessage);
  const candidates = buildCandidateQueue(intent, pools);
  const systemInstruction = buildSystemInstruction(state);

  if (candidates.length === 0) {
    return {
      reply: 'No AI API keys are configured in Vercel. Add AI_API_KEY, GEMINI_KEYS, or GROQ_KEYS.',
      toolLogs: [],
      tool_logs: [],
      brain: 'UNCONFIGURED',
    };
  }

  const failures = [];

  for (const candidate of candidates) {
    const turnToolLogs = [];
    const startedAt = Date.now();

    try {
      const reply =
        candidate.provider === 'groq'
          ? await runGroqTurn({
            apiKey: candidate.key,
            model: candidate.model,
            systemInstruction,
            history,
            userMessage: cleanMessage,
            toolLogs: turnToolLogs,
          })
          : await runGeminiTurn({
            apiKey: candidate.key,
            model: candidate.model,
            systemInstruction,
            history,
            userMessage: cleanMessage,
            toolLogs: turnToolLogs,
          });

      const latencyMs = Date.now() - startedAt;
      const brainTag = `${candidate.provider.toUpperCase()} · ${candidate.model} [Key #${candidate.slot}]`;

      const routerTelemetryLog = {
        id: `exec_router_${Date.now()}`,
        tool: 'brain_router',
        status: 'ok',
        args: { intent, selected: brainTag },
        result: {
          provider: candidate.provider,
          model: candidate.model,
          key_slot: candidate.slot,
          latency_ms: latencyMs,
          failovers: failures.length,
        },
        durationMs: latencyMs,
        timestamp: new Date().toISOString(),
      };

      const allLogs = [routerTelemetryLog, ...turnToolLogs];

      return {
        reply,
        toolLogs: allLogs,
        tool_logs: allLogs,
        brain: brainTag,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const isRateOrAuth = /\b(429|401|403|503|quota|rate|limit)\b/i.test(msg);
      if (isRateOrAuth) {
        markKeyCooldown(candidate.key, 60_000);
      }
      failures.push(`${candidate.provider}#${candidate.slot}: ${msg}`);
    }
  }

  return {
    reply: `All ${candidates.length} configured AI keys failed or hit rate limits. Details: ${failures.join(' | ')}`,
    toolLogs: [],
    tool_logs: [],
    brain: 'EXHAUSTED',
  };
}

export async function processMessage(arg1, history = [], state = {}) {
  const payload =
    arg1 && typeof arg1 === 'object' && 'message' in arg1
      ? arg1
      : { message: String(arg1 || ''), history, state };

  return processAgentTurn(payload);
}

export default {
  processAgentTurn,
  processMessage,
};