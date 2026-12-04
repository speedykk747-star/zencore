import crypto from 'node:crypto';
import * as storageService from './storageService.js';
import { sendCallInviteEmail } from './emailService.js';

export const TOOL_SCHEMAS = [
  {
    name: 'save_memory',
    description:
      'Persist a durable fact, preference, project detail, or context note into long-term memory.',
    parameters: {
      type: 'object',
      properties: {
        category: {
          type: 'string',
          enum: ['preferences', 'work', 'personal', 'system', 'general'],
          description: 'Semantic bucket for the memory record.',
        },
        fact: {
          type: 'string',
          description: 'Concise factual statement to remember.',
        },
      },
      required: ['category', 'fact'],
    },
  },
  {
    name: 'create_task',
    description: 'Create an actionable task or reminder in the persistent task queue.',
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
      'Search the live web for current events, news, prices, sports, or general real-time information without API rate caps.',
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
  {
    name: 'initiate_guest_call',
    description:
      'Create a temporary 30-minute voice call room and email an invite link to a guest so ZEN can speak with them on behalf of K.',
    parameters: {
      type: 'object',
      properties: {
        recipient_name: {
          type: 'string',
          description: 'Name of the person to call.',
        },
        recipient_email: {
          type: 'string',
          description: 'Email address of the recipient.',
        },
        objective: {
          type: 'string',
          description: 'What ZEN should ask or tell the recipient on the call.',
        },
      },
      required: ['recipient_name', 'recipient_email', 'objective'],
    },
  },
  {
    name: 'create_reminder',
    description:
      'Schedule a timed reminder or MacroDroid incoming-call alarm in Supabase reminders table.',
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
        target_at: {
          type: 'string',
          description: 'Exact ISO-8601 timestamp with +05:30 IST offset (e.g. 2026-12-05T07:30:00+05:30).',
        },
        recurrence: {
          type: 'string',
          enum: ['none', 'daily', 'weekdays'],
          description: 'Optional recurrence schedule.',
        },
      },
      required: ['title', 'target_at'],
    },
  },
  {
    name: 'list_reminders',
    description: 'List scheduled reminders from Supabase.',
    parameters: {
      type: 'object',
      properties: {
        status: {
          type: 'string',
          enum: ['pending', 'triggered', 'cancelled', 'all'],
          description: 'Filter reminders by status (defaults to pending).',
        },
      },
    },
  },
  {
    name: 'cancel_reminder',
    description: 'Cancel a pending scheduled reminder by ID or title.',
    parameters: {
      type: 'object',
      properties: {
        id_or_title: {
          type: 'string',
          description: 'UUID or title substring of the reminder to cancel.',
        },
      },
      required: ['id_or_title'],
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

  const headers = { 'User-Agent': 'ZEN-Personal-Assistant/1.0 (https://kkzencore.vercel.app)' };
  const searchUrl = `https://en.wikipedia.org/w/api.php?action=opensearch&search=${encodeURIComponent(query)}&limit=3&namespace=0&format=json`;
  const searchRes = await fetch(searchUrl, { headers, signal: AbortSignal.timeout(5000) });
  if (!searchRes.ok) throw new Error(`Wikipedia search failed (${searchRes.status})`);

  const [, titles = [], , urls = []] = await searchRes.json();
  if (!titles.length) {
    return { found: false, query, message: `No Wikipedia article found for "${query}".` };
  }

  const topTitle = titles[0];
  const summaryUrl = `https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(topTitle.replace(/ /g, '_'))}`;
  const sumRes = await fetch(summaryUrl, { headers, signal: AbortSignal.timeout(5000) });
  if (!sumRes.ok) {
    return { found: true, title: topTitle, url: urls[0], related: titles.slice(1) };
  }

  const sum = await sumRes.json();
  return {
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

  try {
    const res = await fetch(endpoint, {
      headers: { 'User-Agent': 'ZEN-Assistant/1.0' },
      signal: AbortSignal.timeout(5000),
    });

    if (!res.ok) {
      throw new Error(`Google News RSS returned ${res.status}`);
    }

    const xml = await res.text();
    const headlines = parseRssItems(xml);

    if (headlines.length > 0) {
      return {
        source: 'google-news-rss',
        query: query || 'Top Headlines (India)',
        current_time_ist: new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' }),
        headlines,
      };
    }

    return {
      source: 'google-news-rss',
      query,
      headlines: [],
      message: `No recent news headlines found for "${query}".`,
    };
  } catch (err) {
    throw new Error(`Live news lookup failed: ${err instanceof Error ? err.message : 'Network error'}`);
  }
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
    briefingText: summaryLines.join('\n'),
    stats: state.stats,
    topTasks,
    recentMemories,
    generatedAt: new Date().toISOString(),
  };
}

export async function executeTool(toolName, rawArgs = {}) {
  const startedAt = Date.now();
  const executionId = `exec_${crypto.randomBytes(4).toString('hex')}`;

  try {
    let result;
    switch (toolName) {
      case 'save_memory': {
        const saved = await storageService.addMemory({
          category: rawArgs.category ?? 'general',
          fact: rawArgs.fact,
        });
        result = { saved: true, memory: saved };
        break;
      }
      case 'create_task': {
        const created = await storageService.addTask({
          title: rawArgs.title,
          priority: rawArgs.priority ?? 'medium',
          due_date: rawArgs.due_date ?? null,
        });
        result = { created: true, task: created };
        break;
      }
      case 'complete_task': {
        const updated = await storageService.updateTaskStatus(rawArgs.task_id, 'completed');
        if (!updated) throw new Error(`Task ID "${rawArgs.task_id}" was not found.`);
        result = { completed: true, task: updated };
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
      case 'initiate_guest_call': {
        const recipientName = String(rawArgs.recipient_name ?? '').trim();
        const recipientEmail = String(rawArgs.recipient_email ?? '').trim();
        const objective = String(rawArgs.objective ?? '').trim();
        if (!recipientName || !recipientEmail || !objective) {
          throw new Error('recipient_name, recipient_email, and objective are required.');
        }

        const { generateGuestOpeningLine } = await import('./aiBrainService.js');
        const initialGreeting = await generateGuestOpeningLine({
          recipientName,
          objective,
        });
        const room = await storageService.createCallRoom({
          recipientName,
          recipientEmail,
          objective,
          initialGreeting,
        });

        const baseUrl = (
          process.env.PUBLIC_APP_URL ||
          process.env.APP_URL ||
          (process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : 'http://localhost:3000')
        )
          .trim()
          .replace(/\/+$/, '');
        const callUrl = `${baseUrl}/call/${room.id}`;

        const emailInfo = await sendCallInviteEmail({
          to: recipientEmail,
          recipientName,
          callUrl,
          callerName: 'K',
        });

        result = {
          initiated: true,
          roomId: room.id,
          recipientName: room.recipientName,
          recipientEmail: room.recipientEmail,
          callUrl,
          expiresAt: room.expiresAt,
          messageId: emailInfo.messageId,
        };
        break;
      }
      case 'create_reminder': {
        const created = await storageService.createReminder({
          title: rawArgs.title,
          message: rawArgs.message ?? rawArgs.title,
          target_at: rawArgs.target_at,
          recurrence: rawArgs.recurrence ?? 'none',
        });
        result = { scheduled: true, reminder: created };
        break;
      }
      case 'list_reminders': {
        const items = await storageService.listReminders(rawArgs.status ?? 'pending');
        result = { count: items.length, reminders: items };
        break;
      }
      case 'cancel_reminder': {
        const cancelled = await storageService.cancelReminder(rawArgs.id_or_title);
        result = { cancelled, query: rawArgs.id_or_title };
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
      durationMs: Date.now() - startedAt,
      timestamp: new Date().toISOString(),
    };
  } catch (err) {
    return {
      id: executionId,
      tool: toolName,
      status: 'error',
      args: rawArgs,
      result: { error: err instanceof Error ? err.message : 'Tool execution failed' },
      durationMs: Date.now() - startedAt,
      timestamp: new Date().toISOString(),
    };
  }
}
