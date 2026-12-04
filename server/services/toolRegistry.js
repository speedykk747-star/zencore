import crypto from 'node:crypto';
import * as storageService from './storageService.js';
import { sendCallInviteEmail } from './emailService.js';

export const TOOL_SCHEMAS = [
  {
    name: 'save_memory',
    description:
      'Persist a durable fact, preference, project detail, contact email, or context note into Supabase zen_memories.',
    parameters: {
      type: 'object',
      properties: {
        category: {
          type: 'string',
          enum: ['preferences', 'work', 'personal', 'general'],
          description: 'Semantic bucket for the memory record.',
        },
        content: {
          type: 'string',
          description: 'Concise factual statement to remember.',
        },
        importance: {
          type: 'integer',
          description: 'Importance score from 1 (normal) to 5 (critical).',
        },
      },
      required: ['category', 'content'],
    },
  },
  {
    name: 'search_memories',
    description:
      'Query Supabase zen_memories for stored facts, contacts, emails, preferences, or project details.',
    parameters: {
      type: 'object',
      properties: {
        query: {
          type: 'string',
          description: 'Search keyword or phrase (leave empty to retrieve recent memories).',
        },
      },
    },
  },
  {
    name: 'delete_memory',
    description:
      'Delete matching rows from Supabase zen_memories by UUID or keyword.',
    parameters: {
      type: 'object',
      properties: {
        id_or_keyword: {
          type: 'string',
          description: 'Exact memory UUID or keyword matching the memory content to delete.',
        },
      },
      required: ['id_or_keyword'],
    },
  },
  {
    name: 'dispatch_call_room',
    description:
      'Create a temporary 30-minute voice call room in Supabase zen_call_rooms and email the invite link via Gmail SMTP.',
    parameters: {
      type: 'object',
      properties: {
        recipient_email: {
          type: 'string',
          description: 'Email address of the recipient.',
        },
        recipient_name: {
          type: 'string',
          description: 'Name of the recipient.',
        },
        purpose: {
          type: 'string',
          description: 'What ZEN should ask or tell the recipient on the call.',
        },
        opening_message: {
          type: 'string',
          description: 'Optional natural conversational opening line addressed directly to the recipient.',
        },
      },
      required: ['recipient_email', 'recipient_name', 'purpose'],
    },
  },
  {
    name: 'check_call_rooms',
    description:
      'Read live status, messages, and summaries from Supabase zen_call_rooms.',
    parameters: {
      type: 'object',
      properties: {
        room_id: {
          type: 'string',
          description: 'Optional specific room_id to inspect; omit to list recent call rooms.',
        },
      },
    },
  },
  {
    name: 'create_reminder',
    description:
      'Schedule a timed reminder or MacroDroid incoming-call alarm in Supabase reminders table (IST / Asia/Kolkata).',
    parameters: {
      type: 'object',
      properties: {
        title: {
          type: 'string',
          description: 'Short reminder title or topic.',
        },
        message: {
          type: 'string',
          description: 'Spoken briefing message when the alarm triggers.',
        },
        target_time_iso: {
          type: 'string',
          description: 'Exact ISO-8601 timestamp with +05:30 IST offset (e.g. 2026-12-05T07:30:00+05:30).',
        },
        recurrence: {
          type: 'string',
          enum: ['none', 'daily', 'weekdays'],
          description: 'Optional recurrence schedule.',
        },
      },
      required: ['title', 'target_time_iso'],
    },
  },
  {
    name: 'list_or_cancel_reminders',
    description:
      'List pending scheduled reminders or cancel a pending reminder by ID or title.',
    parameters: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: ['list', 'cancel'],
          description: 'Whether to list pending reminders or cancel one.',
        },
        reminder_id_or_title: {
          type: 'string',
          description: 'Required when action is cancel: UUID or title substring.',
        },
      },
      required: ['action'],
    },
  },
  {
    name: 'update_console_setting',
    description:
      'Update a global setting in Supabase zen_settings and immediately apply it on the live HUD.',
    parameters: {
      type: 'object',
      properties: {
        key: {
          type: 'string',
          enum: [
            'silenceTimeoutMs',
            'macrodroidWebhookUrl',
            'reminderLeadSeconds',
            'voiceEnabled',
            'autoSpeak',
            'wordRevealSpeedMs',
            'defaultViewMode',
          ],
          description: 'Setting key to update.',
        },
        value: {
          type: 'string',
          description: 'New value for the setting (numbers, booleans, or strings serialized as string or primitive).',
        },
      },
      required: ['key', 'value'],
    },
  },
  {
    name: 'control_hud_console',
    description:
      'Directly control the ZEN HUD interface (open/close panels, mute/unmute voice, clear chat, or test MacroDroid ring).',
    parameters: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: [
            'open_settings',
            'close_settings',
            'open_reminders',
            'open_memories',
            'open_calls',
            'mute_voice',
            'unmute_voice',
            'clear_chat',
            'test_macrodroid_ring',
          ],
          description: 'HUD control action to execute.',
        },
        payload: {
          type: 'string',
          description: 'Optional string payload for the action.',
        },
      },
      required: ['action'],
    },
  },
  {
    name: 'create_task',
    description: 'Create an actionable task or to-do item in the persistent task queue.',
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
          description: 'Urgency level of the task.',
        },
        due_date: {
          type: 'string',
          description: 'Optional ISO date (YYYY-MM-DD) or natural label.',
        },
      },
      required: ['title'],
    },
  },
  {
    name: 'complete_task',
    description: 'Mark an existing task as completed using its task ID.',
    parameters: {
      type: 'object',
      properties: {
        task_id: {
          type: 'string',
          description: 'Unique identifier of the task (e.g. tsk_1234abcd).',
        },
      },
      required: ['task_id'],
    },
  },
  {
    name: 'get_briefing',
    description:
      'Retrieve a structured operational briefing summarizing pending tasks, priority items, and recent memories.',
    parameters: {
      type: 'object',
      properties: {},
    },
  },
  {
    name: 'get_weather',
    description:
      'Get current live weather and today forecast for any city using Open-Meteo (defaults to Chennai if omitted).',
    parameters: {
      type: 'object',
      properties: {
        city: {
          type: 'string',
          description: 'City name, e.g. "Chennai", "Bengaluru", "Tokyo". Defaults to Chennai.',
        },
      },
    },
  },
  {
    name: 'search_wikipedia',
    description:
      'Look up encyclopedic facts, people, concepts, history, or technical topics on Wikipedia.',
    parameters: {
      type: 'object',
      properties: {
        query: {
          type: 'string',
          description: 'Topic or entity name to look up on Wikipedia.',
        },
      },
      required: ['query'],
    },
  },
  {
    name: 'web_search',
    description:
      'Search the live web for current events, news, prices, sports, or general real-time information.',
    parameters: {
      type: 'object',
      properties: {
        query: {
          type: 'string',
          description: 'Search query string.',
        },
      },
      required: ['query'],
    },
  },
];

const WEATHER_CODES = {
  0: 'Clear sky',
  1: 'Mainly clear',
  2: 'Partly cloudy',
  3: 'Overcast',
  45: 'Fog',
  48: 'Depositing rime fog',
  51: 'Light drizzle',
  53: 'Moderate drizzle',
  55: 'Dense drizzle',
  61: 'Slight rain',
  63: 'Moderate rain',
  65: 'Heavy rain',
  80: 'Slight rain showers',
  81: 'Moderate rain showers',
  82: 'Violent rain showers',
  95: 'Thunderstorm',
};

async function fetchWeather(cityInput) {
  const city = String(cityInput || 'Chennai').trim() || 'Chennai';
  const geoUrl = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(city)}&count=1&language=en&format=json`;
  const geoRes = await fetch(geoUrl, { signal: AbortSignal.timeout(5000) });
  if (!geoRes.ok) throw new Error(`Geocoding failed (${geoRes.status})`);
  const geoData = await geoRes.json();
  const place = geoData.results?.[0];
  if (!place) throw new Error(`Could not locate city "${city}".`);

  const wxUrl =
    `https://api.open-meteo.com/v1/forecast?latitude=${place.latitude}&longitude=${place.longitude}` +
    `&current=temperature_2m,apparent_temperature,relative_humidity_2m,weather_code,wind_speed_10m` +
    `&daily=temperature_2m_max,temperature_2m_min,precipitation_probability_max&timezone=auto&forecast_days=1`;

  const wxRes = await fetch(wxUrl, { signal: AbortSignal.timeout(5000) });
  if (!wxRes.ok) throw new Error(`Weather service returned ${wxRes.status}`);
  const wx = await wxRes.json();

  const cur = wx.current || {};
  const daily = wx.daily || {};
  return {
    ok: true,
    location: `${place.name}${place.admin1 ? `, ${place.admin1}` : ''}, ${place.country}`,
    condition: WEATHER_CODES[cur.weather_code] || `Code ${cur.weather_code}`,
    temperature_c: cur.temperature_2m,
    feels_like_c: cur.apparent_temperature,
    humidity_percent: cur.relative_humidity_2m,
    wind_kmh: cur.wind_speed_10m,
    today_high_c: daily.temperature_2m_max?.[0] ?? null,
    today_low_c: daily.temperature_2m_min?.[0] ?? null,
    rain_chance_percent: daily.precipitation_probability_max?.[0] ?? null,
  };
}

async function fetchWikipedia(queryInput) {
  const query = String(queryInput || '').trim();
  if (!query) throw new Error('Wikipedia query is required.');

  const headers = { 'User-Agent': 'ZEN-Personal-Assistant/1.0' };
  const searchUrl = `https://en.wikipedia.org/w/api.php?action=opensearch&search=${encodeURIComponent(query)}&limit=3&namespace=0&format=json`;
  const searchRes = await fetch(searchUrl, { headers, signal: AbortSignal.timeout(5000) });
  if (!searchRes.ok) throw new Error(`Wikipedia search failed (${searchRes.status})`);

  const [, titles = [], , urls = []] = await searchRes.json();
  if (!titles.length) {
    return { ok: true, found: false, query, message: `No Wikipedia article found for "${query}".` };
  }

  const topTitle = titles[0];
  const summaryUrl = `https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(topTitle.replace(/ /g, '_'))}`;
  const sumRes = await fetch(summaryUrl, { headers, signal: AbortSignal.timeout(5000) });
  if (!sumRes.ok) {
    return { ok: true, found: true, title: topTitle, url: urls[0], related: titles.slice(1) };
  }

  const sum = await sumRes.json();
  return {
    ok: true,
    found: true,
    title: sum.title || topTitle,
    description: sum.description || '',
    extract: (sum.extract || '').slice(0, 900),
    url: sum.content_urls?.desktop?.page || urls[0],
    related: titles.slice(1),
  };
}

function decodeHtmlEntities(str) {
  return str
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/<[^>]+>/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

async function fetchWebSearch(queryInput) {
  const query = String(queryInput || '').trim();
  const isGeneralNews = !query || /^(top|latest|today'?s?|breaking)?\s*(news|headlines|updates)$/i.test(query);

  const endpoint = isGeneralNews
    ? 'https://news.google.com/rss?hl=en-IN&gl=IN&ceid=IN:en'
    : `https://news.google.com/rss/search?q=${encodeURIComponent(query)}&hl=en-IN&gl=IN&ceid=IN:en`;

  const parseRssItems = (xml) => {
    const items = [];
    const itemRegex = /<item>([\s\S]*?)<\/item>/gi;
    let match;

    while ((match = itemRegex.exec(xml)) !== null && items.length < 6) {
      const block = match[1];
      const titleMatch = block.match(/<title>(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?<\/title>/i);
      const pubDateMatch = block.match(/<pubDate>([\s\S]*?)<\/pubDate>/i);
      const sourceMatch = block.match(/<source[^>]*>([\s\S]*?)<\/source>/i);
      const linkMatch = block.match(/<link>([\s\S]*?)<\/link>/i);

      const title = titleMatch ? decodeHtmlEntities(titleMatch[1]) : '';
      if (title) {
        items.push({
          headline: title,
          published_at: pubDateMatch ? pubDateMatch[1].trim() : 'Recent',
          publisher: sourceMatch ? decodeHtmlEntities(sourceMatch[1]) : 'Google News',
          url: linkMatch ? linkMatch[1].trim() : '',
        });
      }
    }
    return items;
  };

  const res = await fetch(endpoint, {
    headers: { 'User-Agent': 'ZEN-Assistant/1.0' },
    signal: AbortSignal.timeout(5000),
  });
  if (!res.ok) {
    throw new Error(`Google News RSS returned ${res.status}`);
  }

  const xml = await res.text();
  const headlines = parseRssItems(xml);
  return {
    ok: true,
    source: 'google-news-rss',
    query: query || 'Top Headlines (India)',
    current_time_ist: new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' }),
    headlines,
  };
}

export async function generateBriefingData() {
  const state = await storageService.getState();
  const pending = state.tasks.filter((t) => t.status !== 'completed');
  const highPriority = pending.filter((t) => t.priority === 'high');

  const topTasks = pending.slice(0, 5).map((t) => ({
    id: t.id,
    title: t.title,
    priority: t.priority,
    due_date: t.due_date,
  }));

  const recentMemories = state.memories
    .filter((m) => m.category !== 'system')
    .slice(0, 4)
    .map((m) => ({
      id: m.id,
      category: m.category,
      fact: m.fact,
    }));

  const summaryLines = [
    `Status Briefing (${new Date().toLocaleTimeString('en-IN', {
      hour: '2-digit',
      minute: '2-digit',
      timeZone: 'Asia/Kolkata',
    })} IST):`,
    `- Pending tasks: ${pending.length} (${highPriority.length} high priority).`,
    topTasks.length > 0
      ? `- Priority queue: ${topTasks.map((t) => `[${t.priority.toUpperCase()}] ${t.title}`).join('; ')}.`
      : '- Priority queue: Clear. No pending tasks.',
    recentMemories.length > 0
      ? `- Active context memories: ${recentMemories.map((m) => m.fact).join(' | ')}.`
      : '- Active context memories: None stored yet.',
  ];

  return {
    ok: true,
    briefingText: summaryLines.join('\n'),
    stats: state.stats,
    topTasks,
    recentMemories,
    generatedAt: new Date().toISOString(),
  };
}

function normalizeSettingValue(key, rawValue) {
  if (key === 'silenceTimeoutMs' || key === 'reminderLeadSeconds' || key === 'wordRevealSpeedMs') {
    const num = Number(rawValue);
    if (!Number.isFinite(num)) throw new Error(`Invalid numeric value for ${key}`);
    return num;
  }
  if (key === 'autoSpeak' || key === 'voiceEnabled') {
    if (typeof rawValue === 'boolean') return rawValue;
    return String(rawValue).toLowerCase() === 'true' || String(rawValue) === '1' || String(rawValue).toLowerCase() === 'on';
  }
  return String(rawValue ?? '').trim();
}

export async function executeTool(toolName, rawArgs = {}) {
  const startedAt = Date.now();
  const executionId = `exec_${crypto.randomBytes(4).toString('hex')}`;

  try {
    let result;
    let hudCommand = null;

    switch (toolName) {
      case 'save_memory': {
        const content = rawArgs.content ?? rawArgs.fact;
        const saved = await storageService.addMemory({
          category: rawArgs.category ?? 'general',
          content,
          importance: rawArgs.importance ?? 2,
        });
        result = { ok: true, id: saved.id, content: saved.content || saved.fact, memory: saved };
        break;
      }
      case 'search_memories': {
        const matches = await storageService.searchMemories(rawArgs.query ?? '');
        result = { ok: true, count: matches.length, memories: matches };
        break;
      }
      case 'delete_memory': {
        const out = await storageService.deleteMemoryByIdOrKeyword(rawArgs.id_or_keyword);
        result = { ok: true, deletedCount: out.count, deleted: out.deleted };
        break;
      }
      case 'dispatch_call_room': {
        const recipientName = String(rawArgs.recipient_name ?? '').trim();
        const recipientEmail = String(rawArgs.recipient_email ?? '').trim();
        const purpose = String(rawArgs.purpose ?? rawArgs.objective ?? '').trim();
        if (!recipientName || !recipientEmail || !purpose) {
          throw new Error('recipient_name, recipient_email, and purpose are required.');
        }

        let openingMessage = String(rawArgs.opening_message ?? '').trim();
        if (!openingMessage) {
          const { generateGuestOpeningLine } = await import('./aiBrainService.js');
          openingMessage = await generateGuestOpeningLine({
            recipientName,
            objective: purpose,
          });
        }

        const room = await storageService.createCallRoom({
          recipientName,
          recipientEmail,
          objective: purpose,
          initialGreeting: openingMessage,
        });

        const baseUrl = (
          process.env.APP_URL ||
          (process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : 'http://localhost:3000')
        )
          .trim()
          .replace(/\/+$/, '');
        const callUrl = `${baseUrl}/call/${room.room_id}`;

        const emailInfo = await sendCallInviteEmail({
          to: recipientEmail,
          recipientName,
          callUrl,
          callerName: 'K',
        });

        result = {
          ok: true,
          room_id: room.room_id,
          callUrl,
          recipient_name: room.recipientName,
          recipient_email: room.recipientEmail,
          expiresAt: room.expiresAt,
          messageId: emailInfo.messageId,
        };
        break;
      }
      case 'check_call_rooms': {
        const rooms = await storageService.listCallRooms(rawArgs.room_id ?? '');
        result = { ok: true, count: rooms.length, rooms };
        break;
      }
      case 'create_reminder': {
        const targetIso = rawArgs.target_time_iso ?? rawArgs.target_at;
        const created = await storageService.createReminder({
          title: rawArgs.title,
          message: rawArgs.message ?? rawArgs.title,
          target_at: targetIso,
          recurrence: rawArgs.recurrence ?? 'none',
        });
        result = { ok: true, reminder: created };
        break;
      }
      case 'list_or_cancel_reminders': {
        const action = String(rawArgs.action || 'list').toLowerCase();
        if (action === 'cancel') {
          const cancelled = await storageService.cancelReminder(rawArgs.reminder_id_or_title);
          result = { ok: true, action: 'cancel', cancelled, query: rawArgs.reminder_id_or_title };
        } else {
          const reminders = await storageService.listReminders('pending');
          result = { ok: true, action: 'list', count: reminders.length, reminders };
        }
        break;
      }
      case 'update_console_setting': {
        const rawKey = String(rawArgs.key ?? '').trim();
        const mappedKey = rawKey === 'voiceEnabled' ? 'autoSpeak' : rawKey;
        const normalizedVal = normalizeSettingValue(rawKey, rawArgs.value);
        const updatedSettings = await storageService.saveSettings({ [mappedKey]: normalizedVal });
        hudCommand = {
          type: 'update_setting',
          key: mappedKey,
          value: normalizedVal,
          settings: updatedSettings,
        };
        result = { ok: true, key: mappedKey, value: normalizedVal, settings: updatedSettings };
        break;
      }
      case 'control_hud_console': {
        const action = String(rawArgs.action ?? '').trim();
        const payload = rawArgs.payload;
        if (action === 'test_macrodroid_ring') {
          const settings = await storageService.getSettings();
          const webhookUrl = String(payload || settings.macrodroidWebhookUrl || '').trim();
          if (!webhookUrl || !webhookUrl.startsWith('http')) {
            throw new Error('MacroDroid Webhook URL is not configured.');
          }
          const sep = webhookUrl.includes('?') ? '&' : '?';
          const res = await fetch(
            `${webhookUrl}${sep}msg=${encodeURIComponent('Test ring from ZEN Core.')}`,
            {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                title: 'ZEN Test Ring',
                message: 'Test ring from ZEN Core.',
                target_time_ist: new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' }),
              }),
              signal: AbortSignal.timeout(8000),
            },
          );
          if (!res.ok) throw new Error(`MacroDroid webhook returned HTTP ${res.status}`);
          result = { ok: true, action, status: res.status };
        } else {
          result = { ok: true, action, payload: payload ?? null };
        }
        hudCommand = { type: action, payload: payload ?? null };
        break;
      }
      case 'create_task': {
        const created = await storageService.addTask({
          title: rawArgs.title,
          priority: rawArgs.priority ?? 'medium',
          due_date: rawArgs.due_date ?? null,
        });
        result = { ok: true, created: true, task: created };
        break;
      }
      case 'complete_task': {
        const updated = await storageService.updateTaskStatus(rawArgs.task_id, 'completed');
        if (!updated) throw new Error(`Task ID "${rawArgs.task_id}" was not found.`);
        result = { ok: true, completed: true, task: updated };
        break;
      }
      case 'get_briefing': {
        result = await generateBriefingData();
        break;
      }
      case 'get_weather': {
        result = await fetchWeather(rawArgs.city);
        break;
      }
      case 'search_wikipedia': {
        result = await fetchWikipedia(rawArgs.query);
        break;
      }
      case 'web_search': {
        result = await fetchWebSearch(rawArgs.query);
        break;
      }
      default:
        throw new Error(`Unknown tool "${toolName}" requested.`);
    }

    return {
      id: executionId,
      tool: toolName,
      status: 'ok',
      args: rawArgs,
      result,
      hudCommand,
      durationMs: Date.now() - startedAt,
      timestamp: new Date().toISOString(),
    };
  } catch (err) {
    return {
      id: executionId,
      tool: toolName,
      status: 'error',
      args: rawArgs,
      result: { ok: false, error: err instanceof Error ? err.message : 'Tool execution failed' },
      hudCommand: null,
      durationMs: Date.now() - startedAt,
      timestamp: new Date().toISOString(),
    };
  }
}
