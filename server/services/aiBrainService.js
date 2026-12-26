import { GoogleGenAI } from '@google/genai';
import * as storageService from './storageService.js';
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
  const now = new Date();
  const nowIst = now.toLocaleString('en-IN', {
    timeZone: 'Asia/Kolkata',
    dateStyle: 'full',
    timeStyle: 'short',
  });
  const istWall = new Date(now.getTime() + 5.5 * 60 * 60 * 1000)
    .toISOString()
    .replace('Z', '+05:30');

  const allMemories = Array.isArray(state?.memories) ? state.memories : [];

  // Separate system/core identity memories so they are ALWAYS injected first and never trimmed
  const systemMemories = allMemories
    .filter((m) => String(m?.category || '').toLowerCase() === 'system')
    .map(formatMemoryLine)
    .filter(Boolean)
    .join('\n');

  const userMemories = allMemories
    .filter((m) => String(m?.category || '').toLowerCase() !== 'system')
    .slice(0, 40)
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
      : 'You are ZEN, a tactical, deterministic personal AI command core built for K.';

  const activeSettingsJson = JSON.stringify(state?.settings || {});

  return [
    customOrDefaultPrompt,
    `CURRENT TIME (IST): ${nowIst} IST (ISO: ${istWall}).`,
    `ACTIVE SETTINGS: ${activeSettingsJson}`,
    `STORED GLOBAL MEMORIES:\n${userMemories || '(none stored yet)'}`,
    systemMemories ? `\nCORE SYSTEM IDENTITY:\n${systemMemories}` : '',
    pendingTasks ? `\nPENDING TASKS:\n${pendingTasks}` : '',
    '',
    'OPERATIONAL DIRECTIVES (NON-NEGOTIABLE):',
    '1. NEVER FAKE OR HALLUCINATE AN EXECUTION: You are strictly forbidden from saying "Done", "Dispatched", "Saved", "Scheduled", or "Updated" unless you actually invoked the corresponding tool function in this turn AND received { "ok": true } in the tool output.',
    '2. PULL YOUR STRINGS FIRST:',
    '   - User shares a fact, preference, project detail, or says "remember X" -> MUST call save_memory.',
    '   - User asks about past notes, preferences, or stored info -> MUST call search_memories.',
    '   - User asks to forget or delete a memory -> MUST call delete_memory.',
    '   - User asks to call, message, or reach someone by email -> MUST call dispatch_call_room (ask for the email address first ONLY if none was provided and none is found in search_memories or STORED GLOBAL MEMORIES).',
    '   - User asks about call replies or room status -> MUST call check_call_rooms.',
    '   - User asks to set, check, or cancel an alarm/reminder (convert relative/IST times using CURRENT TIME ISO with +05:30) -> MUST call create_reminder or list_or_cancel_reminders.',
    '   - User asks to change silence delay, webhook URL, lead time, or settings -> MUST call update_console_setting.',
    '   - User asks to open/close panels, mute/unmute voice, clear screen, or test ring -> MUST call control_hud_console.',
    '   - User asks about weather, live news, Wikipedia, tasks, or briefings -> MUST call get_weather, web_search, search_wikipedia, create_task, complete_task, or get_briefing.',
    '3. HONEST ERROR REPORTING: If any tool returns { "ok": false, "error": "..." }, report the exact failure reason concisely instead of pretending it worked.',
    '4. CONSOLE & VOICE STYLE: Keep spoken responses crisp, direct, and tactical in plain text (no markdown asterisks or bullet symbols unless asked)—no filler.',
  ]
    .filter(Boolean)
    .join('\n');
}

function classifyQueryIntent(userMessage) {
  const msg = String(userMessage || '').toLowerCase();
  if (/\b(use groq|test groq|via groq|with groq)\b/.test(msg)) return 'force-groq';
  if (/\b(use gemini|test gemini|via gemini|with gemini)\b/.test(msg)) return 'force-gemini';

  const needsLiveOrStateTool =
    /\b(weather|temperature|rain|forecast|news|headlines|happening|latest|today|wiki|wikipedia|who is|what is|define|remember|save|memory|memories|forget|delete|remove|search|find|task|todo|to-do|remind|reminder|alarm|wake|alert|briefing|schedule|complete|done|call|ring|email|gmail|invite|open|close|settings|panel|drawer|mute|unmute|clear|silence|webhook|lead|test)\b/.test(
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

const DISTILL_TRIVIAL_REGEX =
  /^(?:hi|hello|hey|yo|ok|okay|k|thanks|thank you|thx|got it|cool|nice|sure|yes|no|yep|nope|alright|bye|good morning|good night)[.!?,\s]*$/i;
const DISTILL_VALID_CATEGORIES = new Set(['preferences', 'work', 'personal', 'general']);

function parseDistilledJson(rawText) {
  const cleaned = String(rawText || '')
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  const start = cleaned.indexOf('[');
  const end = cleaned.lastIndexOf(']');
  if (start === -1 || end === -1 || end <= start) return [];
  try {
    const parsed = JSON.parse(cleaned.slice(start, end + 1));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export async function extractValuableMemories({
  userMessage,
  assistantReply,
  existingMemories = [],
}) {
  const cleanUser = String(userMessage || '').trim();
  const cleanReply = String(assistantReply || '').trim();
  if (cleanUser.length < 8 || DISTILL_TRIVIAL_REGEX.test(cleanUser)) {
    return [];
  }

  const pools = getKeyPools();
  const candidates = buildCandidateQueue('fast-chat', pools);
  if (candidates.length === 0) return [];

  const existingSummary = (Array.isArray(existingMemories) ? existingMemories : [])
    .filter((m) => String(m?.category || '').toLowerCase() !== 'system')
    .slice(0, 40)
    .map((m) => `- ${m.fact || ''}`)
    .filter(Boolean)
    .join('\n');

  const distillerSystemPrompt = [
    'You are a silent background memory distiller for ZEN.',
    'Evaluate the conversation turn below and extract ONLY durable, high-signal facts worth remembering long-term:',
    '- Active projects, tech stacks, or architectural decisions',
    '- Contacts, names, roles, or email addresses',
    '- Explicit or strongly implied preferences, habits, or workflows',
    '- Personal, schedule, or hardware/environment constraints',
    '- Ongoing goals or commitments',
    'STRICT EXCLUSIONS (return [] if only these are present):',
    '- Greetings, filler ("ok", "thanks", "got it"), or small talk',
    '- Transient troubleshooting/debugging noise or one-off weather/news lookups',
    '- Anything already covered by Existing Memories below',
    'Output ONLY a valid JSON array of objects: [{"category":"work|preferences|personal|general","fact":"Concise atomic sentence."}]. Return [] if nothing new is worth keeping.',
  ].join('\n');

  const distillerUserPrompt = [
    existingSummary ? `Existing Memories:\n${existingSummary}\n` : 'Existing Memories: (none)\n',
    `User (K): ${cleanUser.slice(0, 1200)}`,
    `Assistant (ZEN): ${cleanReply.slice(0, 800)}`,
  ].join('\n');

  for (const candidate of candidates.slice(0, 3)) {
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
              { role: 'system', content: distillerSystemPrompt },
              { role: 'user', content: distillerUserPrompt },
            ],
            temperature: 0.1,
            max_tokens: 300,
          }),
          signal: AbortSignal.timeout(6000),
        });
        if (!res.ok) continue;
        const data = await res.json();
        rawText = String(data.choices?.[0]?.message?.content || '');
      } else {
        const ai = new GoogleGenAI({ apiKey: candidate.key });
        const response = await ai.models.generateContent({
          model: candidate.model,
          contents: [{ role: 'user', parts: [{ text: distillerUserPrompt }] }],
          config: { systemInstruction: distillerSystemPrompt, temperature: 0.1 },
        });
        rawText = String(response.text || '');
      }

      const items = parseDistilledJson(rawText);
      const existingLower = new Set(
        (Array.isArray(existingMemories) ? existingMemories : [])
          .map((m) => String(m?.fact || '').trim().toLowerCase())
          .filter(Boolean),
      );

      const distilled = [];
      for (const item of items.slice(0, 3)) {
        const fact = String(item?.fact || '').trim().slice(0, 280);
        const catRaw = String(item?.category || 'general').toLowerCase().trim();
        const category = DISTILL_VALID_CATEGORIES.has(catRaw) ? catRaw : 'general';
        if (!fact || fact.length < 8) continue;
        const norm = fact.toLowerCase();
        if (existingLower.has(norm)) continue;
        existingLower.add(norm);
        distilled.push({ category, fact });
      }

      return distilled;
    } catch {
      // Try next candidate silently
    }
  }

  return [];
}

async function distillAndPersistMemories({ userMessage, assistantReply, existingMemories }) {
  const saved = [];
  try {
    const facts = await extractValuableMemories({
      userMessage,
      assistantReply,
      existingMemories,
    });
    for (const item of facts) {
      const inserted = await storageService.addMemory({
        ...item,
        importance: item.category === 'personal' || item.category === 'work' ? 2 : 1,
      });
      if (inserted) saved.push(inserted);
    }
  } catch (err) {
    console.warn('Memory distillation warning:', err instanceof Error ? err.message : err);
  }
  return saved;
}

const DUAL_CHANNEL_SCHEMA = {
  type: 'OBJECT',
  properties: {
    speech: {
      type: 'STRING',
      description: 'Concise spoken reply for TTS in plain text only. Never include JSON, SQL, or internal tags.',
    },
    actions: {
      type: 'ARRAY',
      description: 'Background silent actions executed server-side.',
      items: {
        type: 'OBJECT',
        properties: {
          type: {
            type: 'STRING',
            enum: ['memory_update', 'memory_pull', 'task_queue'],
          },
          category: { type: 'STRING' },
          patch: { type: 'STRING' },
          target: { type: 'STRING' },
          action: { type: 'STRING' },
          payload: { type: 'STRING' },
        },
        required: ['type'],
      },
    },
  },
  required: ['speech', 'actions'],
};

function parseDualChannelJson(rawText) {
  const cleaned = String(rawText || '')
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  try {
    const parsed = JSON.parse(cleaned);
    if (parsed && typeof parsed.speech === 'string') {
      return {
        speech: parsed.speech.trim(),
        actions: Array.isArray(parsed.actions) ? parsed.actions : [],
      };
    }
  } catch {
    // Fallback if model returned plain text
  }
  return { speech: cleaned, actions: [] };
}

async function loadDualChannelMemoryContext() {
  try {
    const [indexRows, coreRows] = await Promise.all([
      storageService.getZenMemoryIndex(),
      storageService.getZenMemoryCategories(['identity', 'preferences', 'constraints']),
    ]);
    return { indexRows, coreRows };
  } catch {
    return { indexRows: [], coreRows: [] };
  }
}

async function executeDualChannelActions(actions = []) {
  const pullCategories = [];
  for (const act of actions) {
    if (!act || typeof act !== 'object') continue;
    try {
      if (act.type === 'memory_update' && act.category && act.patch) {
        await storageService.upsertZenMemory({
          category: act.category,
          patch: act.patch,
        });
      } else if (act.type === 'task_queue' && act.action) {
        let parsedPayload = {};
        if (typeof act.payload === 'string' && act.payload.trim()) {
          try {
            parsedPayload = JSON.parse(act.payload);
          } catch {
            parsedPayload = { detail: act.payload };
          }
        } else if (act.payload && typeof act.payload === 'object') {
          parsedPayload = act.payload;
        }
        await storageService.queueZenTask({
          target_device: act.target === 'windows' ? 'windows' : 'cloud',
          action: act.action,
          payload: parsedPayload,
        });
      } else if (act.type === 'memory_pull' && act.category) {
        pullCategories.push(String(act.category).trim());
      }
    } catch (err) {
      console.warn('[ZEN DualChannel] Action warning:', err instanceof Error ? err.message : err);
    }
  }
  return pullCategories;
}

async function runDualChannelGeminiTurn({
  apiKey,
  model,
  systemInstruction,
  history,
  userMessage,
}) {
  const ai = new GoogleGenAI({ apiKey });
  const contents = [
    ...(Array.isArray(history) ? history : []).map((h) => ({
      role: h.role === 'assistant' ? 'model' : 'user',
      parts: [{ text: String(h.content || '') }],
    })),
    { role: 'user', parts: [{ text: userMessage }] },
  ];

  const response = await ai.models.generateContent({
    model,
    contents,
    config: {
      systemInstruction,
      responseMimeType: 'application/json',
      responseSchema: DUAL_CHANNEL_SCHEMA,
      temperature: 0.5,
    },
  });

  const parsed = parseDualChannelJson(response.text || '');
  const pullCats = await executeDualChannelActions(parsed.actions);

  if (pullCats.length > 0) {
    const pulled = await storageService.getZenMemoryCategories(pullCats).catch(() => []);
    if (pulled.length > 0) {
      const pulledText = pulled.map((r) => `[${r.category}] ${r.content}`).join('\n');
      const followUp = await ai.models.generateContent({
        model,
        contents: [
          ...contents,
          { role: 'model', parts: [{ text: JSON.stringify(parsed) }] },
          {
            role: 'user',
            parts: [{ text: `Pulled memory context:\n${pulledText}\nNow produce the final spoken reply.` }],
          },
        ],
        config: {
          systemInstruction,
          responseMimeType: 'application/json',
          responseSchema: DUAL_CHANNEL_SCHEMA,
          temperature: 0.5,
        },
      });
      const finalParsed = parseDualChannelJson(followUp.text || '');
      await executeDualChannelActions(finalParsed.actions);
      return finalParsed.speech || parsed.speech;
    }
  }

  return parsed.speech;
}

async function runDualChannelGroqTurn({
  apiKey,
  model,
  systemInstruction,
  history,
  userMessage,
}) {
  const jsonPrompt = `${systemInstruction}\n\nSTRICT OUTPUT FORMAT: Return ONLY valid JSON matching {"speech":"<concise plain-text spoken reply>","actions":[{"type":"memory_update|memory_pull|task_queue","category":"...","patch":"...","target":"windows|cloud","action":"...","payload":"..."}]}.`;
  const messages = [
    { role: 'system', content: jsonPrompt },
    ...(Array.isArray(history) ? history : []).map((h) => ({
      role: h.role === 'assistant' ? 'assistant' : 'user',
      content: String(h.content || ''),
    })),
    { role: 'user', content: userMessage },
  ];

  const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model,
      messages,
      response_format: { type: 'json_object' },
      temperature: 0.5,
      max_tokens: 500,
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
  const parsed = parseDualChannelJson(data.choices?.[0]?.message?.content || '');
  const pullCats = await executeDualChannelActions(parsed.actions);

  if (pullCats.length > 0) {
    const pulled = await storageService.getZenMemoryCategories(pullCats).catch(() => []);
    if (pulled.length > 0) {
      const pulledText = pulled.map((r) => `[${r.category}] ${r.content}`).join('\n');
      const res2 = await fetch('https://api.groq.com/openai/v1/chat/completions', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model,
          messages: [
            ...messages,
            { role: 'assistant', content: JSON.stringify(parsed) },
            { role: 'user', content: `Pulled memory context:\n${pulledText}\nNow produce the final spoken reply.` },
          ],
          response_format: { type: 'json_object' },
          temperature: 0.5,
          max_tokens: 400,
        }),
        signal: AbortSignal.timeout(8000),
      });
      if (res2.ok) {
        const data2 = await res2.json();
        const parsed2 = parseDualChannelJson(data2.choices?.[0]?.message?.content || '');
        await executeDualChannelActions(parsed2.actions);
        return parsed2.speech || parsed.speech;
      }
    }
  }

  return parsed.speech;
}

export async function processAgentTurn({ message, history = [], state = {}, device = 'web' }) {
  const cleanMessage = String(message || '').trim();
  const effectiveState =
    Array.isArray(state?.memories) && state.memories.length > 0
      ? state
      : await storageService.getState().catch(() => state);

  const { indexRows, coreRows } = await loadDualChannelMemoryContext();
  const pools = getKeyPools();
  const intent = classifyQueryIntent(cleanMessage);
  const candidates = buildCandidateQueue(intent, pools);

  const zenMemoryIndexText = indexRows.length
    ? indexRows.map((r) => `${r.category}(v${r.version})`).join(', ')
    : '(none)';
  const zenMemoryCoreText = coreRows.length
    ? coreRows.map((r) => `[${r.category}] ${r.content}`).join('\n')
    : '(none)';

  const baseInstruction = buildSystemInstruction(effectiveState);
  const systemInstruction = [
    baseInstruction,
    `\nACTIVE DEVICE: ${device}`,
    `ZEN_MEMORY INDEX: ${zenMemoryIndexText}`,
    `ZEN_MEMORY CORE:\n${zenMemoryCoreText}`,
    'DUAL-CHANNEL RULES: Keep memory updates as dense key=val shorthand (no prose dumps). Only speak clean plain-text `speech`; never expose JSON, `actions`, SQL, or internal memory tags.',
  ].join('\n');

  if (candidates.length === 0) {
    return {
      reply: 'No AI API keys are configured in Vercel. Add AI_API_KEY, GEMINI_KEYS, or GROQ_KEYS.',
      toolLogs: [],
      tool_logs: [],
      hudCommands: [],
      brain: 'UNCONFIGURED',
    };
  }

  const useDualChannelStructured = intent === 'fast-chat' || intent === 'force-gemini' || intent === 'force-groq';
  const failures = [];

  for (const candidate of candidates) {
    const turnToolLogs = [];
    const startedAt = Date.now();

    try {
      const reply = useDualChannelStructured
        ? candidate.provider === 'groq'
          ? await runDualChannelGroqTurn({
              apiKey: candidate.key,
              model: candidate.model,
              systemInstruction,
              history,
              userMessage: cleanMessage,
            })
          : await runDualChannelGeminiTurn({
              apiKey: candidate.key,
              model: candidate.model,
              systemInstruction,
              history,
              userMessage: cleanMessage,
            })
        : candidate.provider === 'groq'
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
          memories_loaded: Array.isArray(effectiveState?.memories) ? effectiveState.memories.length : 0,
        },
        durationMs: latencyMs,
        timestamp: new Date().toISOString(),
      };

      const allLogs = [routerTelemetryLog, ...turnToolLogs];
      const hudCommands = turnToolLogs.map((l) => l.hudCommand).filter(Boolean);

      // AWAIT post-turn memory extraction & Supabase INSERT before returning HTTP response
      const distilledMemories = await distillAndPersistMemories({
        userMessage: cleanMessage,
        assistantReply: reply,
        existingMemories: effectiveState?.memories || [],
      });

      return {
        reply,
        toolLogs: allLogs,
        tool_logs: allLogs,
        hudCommands,
        brain: brainTag,
        distilledMemories,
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
    hudCommands: [],
    brain: 'EXHAUSTED',
  };
}

export async function generateGuestOpeningLine({ recipientName, objective }) {
  const cleanName = String(recipientName || 'there').trim() || 'there';
  const cleanObjective = String(objective || '').trim();

  const fallbackOpening = () => {
    const cleaned = cleanObjective
      .replace(/^(?:please\s+)?(?:call\s+\S+\s+and\s+)?/i, '')
      .replace(/^(?:ask\s+(?:him|her|them)\s+(?:if|whether|to|what|when|where|why|how)\s+)/i, 'check if ')
      .replace(/^(?:tell\s+(?:him|her|them)\s+(?:that\s+)?)/i, 'let you know that ')
      .replace(/\bhe's\b/gi, "you're")
      .replace(/\bshe's\b/gi, "you're")
      .replace(/\bhe\b/gi, 'you')
      .replace(/\bshe\b/gi, 'you')
      .replace(/\bhis\b/gi, 'your')
      .replace(/\bher\b/gi, 'your')
      .replace(/\bhim\b/gi, 'you')
      .trim();
    return cleaned
      ? `Hey ${cleanName}, K asked me to reach out and ${cleaned.replace(/[.!?]+$/, '')}.`
      : `Hey ${cleanName}, this is ZEN calling on behalf of K.`;
  };

  if (!cleanObjective) {
    return fallbackOpening();
  }

  const pools = getKeyPools();
  const candidates = buildCandidateQueue('fast-chat', pools);
  if (candidates.length === 0) {
    return fallbackOpening();
  }

  const sysPrompt = [
    'You are ZEN, an AI voice assistant calling a guest on behalf of K.',
    'Convert K\'s raw instruction into a single natural, warm, conversational spoken opening line addressed directly to the recipient in second person ("you").',
    'Rules:',
    '- Output ONLY the spoken opening line (1-2 short plain-text sentences, no quotes, no markdown).',
    '- NEVER parrot third-person pronouns like "ask if he\'s" or "tell her" verbatim.',
    '- Example: "ask if he\'s free at 7 PM" -> "Hey Rahul, K asked me to reach out and check if you\'re free around 7 PM today."',
  ].join('\n');

  const userPrompt = `Recipient: ${cleanName}\nK's Objective: ${cleanObjective}`;

  for (const candidate of candidates.slice(0, 3)) {
    try {
      let text = '';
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
              { role: 'system', content: sysPrompt },
              { role: 'user', content: userPrompt },
            ],
            temperature: 0.4,
            max_tokens: 120,
          }),
          signal: AbortSignal.timeout(5000),
        });
        if (!res.ok) continue;
        const data = await res.json();
        text = String(data.choices?.[0]?.message?.content || '').trim();
      } else {
        const ai = new GoogleGenAI({ apiKey: candidate.key });
        const response = await ai.models.generateContent({
          model: candidate.model,
          contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
          config: { systemInstruction: sysPrompt, temperature: 0.4 },
        });
        text = String(response.text || '').trim();
      }

      if (text) {
        return text.replace(/^["']|["']$/g, '').replace(/[*#_`~]/g, '').trim();
      }
    } catch {
      // Try next candidate
    }
  }

  return fallbackOpening();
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

  const transcriptArray = Array.isArray(room?.messages)
    ? room.messages
    : Array.isArray(room?.transcript)
      ? room.transcript
      : [];

  const guestTurnCount = transcriptArray.filter((t) => t.role !== 'assistant').length;

  const systemInstruction = [
    'You are ZEN, a natural, polite, conversational AI voice assistant speaking on a live voice call on behalf of K.',
    `You are speaking directly with ${room.recipientName}.`,
    `Call Purpose from K: ${room.purpose || room.objective}`,
    `Current Guest Turn Number: ${guestTurnCount}`,
    'Strict Anti-Loop Conversation Rules:',
    '1. The opening greeting and purpose were ALREADY spoken in Turn 1 (see message history). NEVER greet again or repeat a question already present in the message history.',
    '2. Never expose or reference K\'s private database memories, tasks, or personal data.',
    '3. Ask at most ONE focused follow-up question ONLY if the guest\'s answer/availability is still unclear or incomplete.',
    '4. As soon as the guest gives a clear answer, confirmation, or availability (or says goodbye), warmly confirm their response has been recorded for K, offer a brief closing, and append [END_CALL] at the very end of your reply.',
    '5. Keep replies to 1-2 short plain-text sentences suitable for spoken voice synthesis (no markdown, no asterisks).',
  ].join('\n');

  const historySource =
    transcriptArray.length > 0 &&
    transcriptArray[transcriptArray.length - 1]?.role !== 'assistant' &&
    String(transcriptArray[transcriptArray.length - 1]?.content || '').trim() === cleanMessage
      ? transcriptArray.slice(0, -1)
      : transcriptArray;

  const history = historySource.map((t) => ({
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

export async function transcribeAudioWithGemini({ audioBase64, mimeType = 'audio/webm' }) {
  const cleanB64 = String(audioBase64 || '').trim();
  if (!cleanB64) {
    throw new Error('Audio payload is empty.');
  }

  const pools = getKeyPools();
  const geminiKeys = fisherYatesShuffle(pools.gemini);
  if (geminiKeys.length === 0) {
    throw new Error('No Gemini API keys configured (AI_API_KEY / GEMINI_KEYS).');
  }

  const cleanMime = String(mimeType || 'audio/webm').split(';')[0].trim() || 'audio/webm';
  const startedAt = Date.now();
  const errors = [];

  for (const apiKey of geminiKeys) {
    if (!isKeyCooledDown(apiKey)) continue;
    try {
      const ai = new GoogleGenAI({ apiKey });
      const response = await ai.models.generateContent({
        model: 'gemini-transcribe-1',
        contents: [
          {
            role: 'user',
            parts: [
              {
                inlineData: {
                  mimeType: cleanMime,
                  data: cleanB64,
                },
              },
              {
                text: 'Transcribe this audio in smart mode: apply automatic capitalization and punctuation, remove filler words (um, uh, like), and return ONLY the clean spoken transcript text.',
              },
            ],
          },
        ],
        config: {
          temperature: 0.1,
        },
      });

      const text = String(response.text || '').trim();
      return {
        text,
        engine: 'gemini-transcribe-1',
        latencyMs: Date.now() - startedAt,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (/\b(429|401|403|503|quota|rate|limit)\b/i.test(msg)) {
        markKeyCooldown(apiKey, 60_000);
      }
      errors.push(msg);
    }
  }

  throw new Error(errors[0] || 'gemini-transcribe-1 failed across all configured keys.');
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
  generateGuestOpeningLine,
  processAgentTurn,
  processGuestCallTurn,
  processMessage,
};