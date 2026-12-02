import { GoogleGenAI } from '@google/genai';
import { TOOL_SCHEMAS, executeTool } from './toolRegistry.js';
import * as storageService from './storageService.js';

const apiKey = process.env.AI_API_KEY?.trim();
const isLiveBrain = Boolean(apiKey && !apiKey.startsWith('stub'));
const ai = isLiveBrain ? new GoogleGenAI({ apiKey }) : null;

const GEMINI_TOOLS = [
  {
    functionDeclarations: TOOL_SCHEMAS.map((tool) => ({
      name: tool.name,
      description: tool.description,
      parametersJsonSchema: tool.parameters,
    })),
  },
];

export function getBrainStatus() {
  return {
    mode: isLiveBrain ? 'gemini-3.8-flash' : 'unconfigured',
    apiKeyConfigured: isLiveBrain,
    registeredTools: TOOL_SCHEMAS.map((t) => t.name),
  };
}

export async function processMessage(message, history = []) {
  const cleanMessage = String(message ?? '').trim();
  const safeHistory = Array.isArray(history) ? history.slice(-12) : [];

  if (!ai) {
    throw new Error('AI_API_KEY is missing or still set to a stub value.');
  }

  const recentMemories = await storageService.getMemories().catch(() => []);
  const memoryContext =
    recentMemories.length > 0
      ? recentMemories
          .slice(0, 15)
          .map((m) => `- [${m.category}] ${m.fact}`)
          .join('\n')
      : 'No stored memories yet.';

  const systemInstruction = [
    'You are JARVIS Core, a concise, sharp personal operations assistant.',
    `Current date/time: ${new Date().toISOString()}`,
    '',
    'Stored User Memories:',
    memoryContext,
    '',
    'Rules:',
    '- Use save_memory whenever the user asks you to remember a fact, preference, or note.',
    '- Use create_task whenever the user asks to track, schedule, or add a task or reminder.',
    '- Use get_briefing when the user asks for a status update, summary, or pending tasks.',
    '- Confirm tool actions concisely after executing them.',
  ].join('\n');

  const contents = safeHistory.map((turn) => ({
    role: turn.role === 'assistant' ? 'model' : 'user',
    parts: [{ text: turn.content }],
  }));
  contents.push({ role: 'user', parts: [{ text: cleanMessage }] });

  const tool_logs = [];
  let finalReply = '';

  for (let step = 0; step < 4; step++) {
    const response = await ai.models.generateContent({
      model: 'gemini-3.8-flash',
      contents,
      config: {
        systemInstruction,
        tools: GEMINI_TOOLS,
        temperature: 0.3,
      },
    });

    const calls = response.functionCalls;

    if (!calls || calls.length === 0) {
      finalReply = response.text?.trim() || 'Done.';
      break;
    }

    const modelContent = response.candidates?.[0]?.content;
    if (modelContent) {
      contents.push(modelContent);
    }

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
              : { error: logEntry.result?.error || 'Tool execution failed' },
        },
      });
    }

    contents.push({
      role: 'user',
      parts: responseParts,
    });
  }

  return {
    reply: finalReply || 'Action completed.',
    tool_logs,
    timestamp: new Date().toISOString(),
    meta: {
      brain: 'gemini-3.8-flash',
      historyCount: safeHistory.length,
    },
  };
}
