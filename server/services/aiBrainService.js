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

export function getBrainStatus() {
  const pools = getKeyPools();
  const totalKeys = pools.gemini.length + pools.groq.length;
  if (totalKeys === 0) {
    return { mode: 'unconfigured', geminiCount: 0, groqCount: 0 };
  }
  if (pools.gemini.length > 0 && pools.groq.length > 0) {
    return {
      mode: `roulette (${pools.gemini.length}G/${pools.groq.length}Q)`,
      geminiCount: pools.gemini.length,
      groqCount: pools.groq.length,
    };
  }
  return {
    mode: pools.groq.length > 0 ? `groq (${pools.groq.length})` : `gemini (${pools.gemini.length})`,
    geminiCount: pools.gemini.length,
    groqCount: pools.groq.length,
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

function formatMemoryLine(m) {
  if (!m) return '';
  if (typeof m === 'string') return `- ${m}`;
  const cat = m.category || 'general';
  const text = m.fact || m.content || m.text || m.value || '';
  return text ? `- [${cat}] ${text}` : '';
}

function buildSystemInstruction(state = {}) {
  const nowIst = new Date().toLocaleString('en-IN', {
    timeZone: 'Asia/Kolkata',
    dateStyle: 'full',
    timeStyle: 'short',
  });

  const allMemories = Array.isArray(state?.memories) ? state.memories : [];

  // Separate system/core identity memories so they are ALWAYS injected first and never trimmed
  const systemMemories = allMemories
    .filter((m) => String(m?.category || '').toLowerCase() === 'system')
    .map(formatMemoryLine)
    .filter(Boolean)
    .join('\n');

  const userMemories = allMemories
    .filter((m) => String(m?.category || '').toLowerCase() !== 'system')
    .slice(0, 25)
    .map(formatMemoryLine)
    .filter(Boolean)
    .join('\n');

  const pendingTasks = (Array.isArray(state?.tasks) ? state.tasks : [])
    .filter((t) => t.status !== 'completed')
    .slice(0, 10)
    .map((t) => `- (${t.id}) [${t.priority || 'normal'}] ${t.title}`)
    .join('\n');

  const customOrDefaultPrompt =
    typeof state?.systemPrompt === 'string' && state.systemPrompt.trim()
      ? state.systemPrompt.trim()
      : 'You are ZEN, a sharp, ultra-fast, loyal personal AI assistant built for K.';

  return [
    customOrDefaultPrompt,
    `Current local time in Chennai, India: ${nowIst} IST.`,
    'Behavior Rules:',
    '- Always address the user naturally according to the Core System Memory & User Profile below.',
    '- Reply concisely, directly, and naturally in plain spoken text—never use markdown asterisks, bullet symbols, or code blocks unless explicitly asked so voice synthesis reads smoothly.',
    '- Use get_weather when asked about current weather, temperature, rain, or forecasts.',
    '- Use web_search (NOT search_wikipedia) whenever asked about current news, live headlines, recent events, or anything happening right now.',
    '- Use search_wikipedia ONLY for static historical facts, biographies, science concepts, or definitions.',
    '- ONLY call save_memory when explicitly asked to remember or save a personal fact.',
    '- ONLY call create_task when explicitly asked to add a task, reminder, or to-do.',
    '- ONLY call complete_task when explicitly asked to mark a task done.',
    '- ONLY call get_briefing when asked for a status briefing, schedule, or pending tasks.',
    '- Guest Call Protocol (whenever K asks to call, ring, or reach out to someone):',
    '  1. Check Memory First: Scan the Saved Database Memories and Core System Memory below for that person\'s email address. If found, pass it straight into initiate_guest_call immediately without asking K.',
    '  2. Ask for Email If Missing: If no email address exists in memory for that person, do NOT guess or fail—ask K directly in one short spoken sentence (e.g., "I don\'t have Rahul\'s email yet—what\'s his Gmail ID?") and hold the pending call objective in conversation context.',
    '  3. Save & Dispatch Immediately: As soon as K provides the email ID in the next turn, automatically call save_memory with "<recipient_name>\'s email is <email>" (category "personal") AND immediately invoke initiate_guest_call with the original objective in the same turn so K never has to repeat the command.',
    systemMemories ? `\nCore System Memory & Operator Identity:\n${systemMemories}` : '',
    userMemories ? `\nSaved Database Memories:\n${userMemories}` : '',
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
    /\b(weather|temperature|rain|forecast|news|headlines|happening|latest|today|wiki|wikipedia|who is|what is|define|remember|save|memory|task|todo|to-do|remind|briefing|schedule|complete|done|call|ring|email|gmail|invite)\b/.test(
      msg
    ) || msg.includes('@');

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
          memories_loaded: Array.isArray(state?.memories) ? state.memories.length : 0,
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

export async function processGuestCallTurn({ room, guestMessage }) {
  const cleanMessage = String(guestMessage || '').trim();
  if (!cleanMessage) {
    return { reply: 'Sorry, I did not catch that. Could you repeat?', ended: false, summary: null };
  }

  const pools = getKeyPools();
  const candidates = buildCandidateQueue('fast-chat', pools);
  if (candidates.length === 0) {
    return {
      reply: 'AI voice routing is currently unavailable. Please let K know directly.',
      ended: true,
      summary: `Guest call with ${room.recipientName} failed: no AI keys configured.`,
    };
  }

  const systemInstruction = [
    'You are ZEN, a calm, polite, concise AI voice assistant speaking on a live guest voice call on behalf of K.',
    `You are speaking with ${room.recipientName}.`,
    `Call Objective: ${room.objective}`,
    'Strict Rules:',
    '- Stay strictly focused on the Call Objective above. Never reveal or reference any private information outside this call.',
    '- Reply in 1 to 2 short, natural plain-text sentences suitable for spoken voice synthesis (no markdown, no asterisks, no bullet points).',
    '- Once the Call Objective is clearly answered/resolved OR the guest says goodbye / wants to end the call, say a brief polite closing and append [END_CALL] at the very end of your reply.',
  ].join('\n');

  const history = (Array.isArray(room?.transcript) ? room.transcript : []).map((t) => ({
    role: t.role === 'assistant' ? 'assistant' : 'user',
    content: String(t.content || ''),
  }));

  for (const candidate of candidates) {
    try {
      let rawText = '';
      if (candidate.provider === 'groq') {
        const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${candidate.key}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            model: candidate.model,
            messages: [
              { role: 'system', content: systemInstruction },
              ...history,
              { role: 'user', content: cleanMessage },
            ],
            temperature: 0.5,
            max_tokens: 240,
          }),
          signal: AbortSignal.timeout(8000),
        });
        if (!res.ok) {
          const errBody = await res.text().catch(() => '');
          throw new Error(`Groq HTTP ${res.status}: ${errBody.slice(0, 120)}`);
        }
        const data = await res.json();
        rawText = String(data.choices?.[0]?.message?.content || '').trim();
      } else {
        const ai = new GoogleGenAI({ apiKey: candidate.key });
        const contents = [
          ...history.map((h) => ({
            role: h.role === 'assistant' ? 'model' : 'user',
            parts: [{ text: h.content }],
          })),
          { role: 'user', parts: [{ text: cleanMessage }] },
        ];
        const response = await ai.models.generateContent({
          model: candidate.model,
          contents,
          config: { systemInstruction, temperature: 0.5 },
        });
        rawText = String(response.text || '').trim();
      }

      if (!rawText) throw new Error('Empty guest call response');

      const ended = /\[END_CALL\]/i.test(rawText);
      const reply = rawText.replace(/\[END_CALL\]/gi, '').trim();
      const summary = ended
        ? `Guest call with ${room.recipientName} (${room.objective}) completed. Last guest reply: "${cleanMessage.slice(0, 180)}". ZEN closing: "${reply.slice(0, 180)}".`
        : null;

      return { reply, ended, summary };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (/\b(429|401|403|503|quota|rate|limit)\b/i.test(msg)) {
        markKeyCooldown(candidate.key, 60_000);
      }
    }
  }

  return {
    reply: 'I am having trouble connecting right now. Please message K directly.',
    ended: true,
    summary: `Guest call with ${room.recipientName} ended due to AI router exhaustion.`,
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
  getBrainStatus,
  processAgentTurn,
  processGuestCallTurn,
  processMessage,
};