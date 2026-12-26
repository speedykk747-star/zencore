import crypto from 'node:crypto';
import { createClient } from '@supabase/supabase-js';

const VALID_PRIORITIES = new Set(['high', 'medium', 'low']);
const VALID_CATEGORIES = new Set(['preferences', 'work', 'personal', 'system', 'general']);

function normalizeDbUrl(raw) {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return '';
  try {
    return new URL(trimmed).origin;
  } catch {
    return '';
  }
}

const dbUrl = normalizeDbUrl(process.env.DB_URL);
const dbKey = (process.env.DB_SERVICE_KEY || '').trim();
const anonKey = (process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY || '').trim();

const isSupabaseEnabled = Boolean(
  dbUrl && dbKey && dbUrl.startsWith('http') && !dbKey.startsWith('stub')
);

if (!isSupabaseEnabled) {
  console.error(
    '[ZEN Storage] CRITICAL: DB_URL and DB_SERVICE_KEY are required. Persistent cloud storage is unavailable.'
  );
}

const supabase = isSupabaseEnabled
  ? createClient(dbUrl, dbKey, { auth: { persistSession: false } })
  : null;

function requireSupabase() {
  if (!supabase) {
    throw new Error(
      'Supabase database is not configured. Set DB_URL and DB_SERVICE_KEY in environment variables.'
    );
  }
  return supabase;
}

const CORE_PERSONA_MEMORY = {
  id: 'sys_persona_core',
  category: 'system',
  fact: 'PERSONA: Your name is ZEN. Address the user as K. You are calm, sharp, dryly witty, fiercely loyal, and concise. Keep replies crisp (1-3 short plain-text sentences without markdown bullets or asterisks so voice synthesis sounds natural), and act like a sharp co-pilot rather than a robotic form-filler.',
  content:
    'PERSONA: Your name is ZEN. Address the user as K. You are calm, sharp, dryly witty, fiercely loyal, and concise. Keep replies crisp (1-3 short plain-text sentences without markdown bullets or asterisks so voice synthesis sounds natural), and act like a sharp co-pilot rather than a robotic form-filler.',
  importance: 10,
  created_at: '2026-01-01T00:00:00.000Z',
  locked: true,
};

export const DEFAULT_SYSTEM_PROMPT =
  'You are ZEN, a sharp, ultra-fast, loyal personal AI assistant built for K.';

export const DEFAULT_ZEN_SETTINGS = {
  silenceTimeoutMs: 1800,
  autoSpeak: true,
  wordRevealSpeedMs: 45,
  defaultViewMode: 'hud',
  speechRate: 1.04,
  speechPitch: 0.95,
  voiceName: '',
  macrodroidWebhookUrl: '',
  reminderLeadSeconds: 15,
};

const CALL_ROOM_TTL_MS = 30 * 60 * 1000; // 30 minutes

export function getStorageMode() {
  return supabase ? 'supabase' : 'unconfigured';
}

export function getPublicRealtimeConfig() {
  if (!isSupabaseEnabled || !anonKey) return null;
  return {
    supabaseUrl: dbUrl,
    supabaseAnonKey: anonKey,
  };
}

// --- Tasks ---

export async function getTasks() {
  const db = requireSupabase();
  const { data, error } = await db
    .from('tasks')
    .select('*')
    .order('created_at', { ascending: false });
  if (error) {
    throw new Error(`Supabase getTasks failed: ${error.message}`);
  }
  return data ?? [];
}

export async function addTask({ title, priority = 'medium', due_date = null }) {
  const db = requireSupabase();
  const cleanTitle = String(title ?? '').trim().slice(0, 240);
  if (!cleanTitle) throw new Error('Task title is required.');

  const normalizedPriority = String(priority ?? 'medium').toLowerCase().trim();
  const safePriority = VALID_PRIORITIES.has(normalizedPriority) ? normalizedPriority : 'medium';
  const cleanDueDate = due_date ? String(due_date).trim().slice(0, 40) : null;

  const record = {
    id: `tsk_${crypto.randomBytes(4).toString('hex')}`,
    title: cleanTitle,
    priority: safePriority,
    due_date: cleanDueDate,
    status: 'pending',
    created_at: new Date().toISOString(),
  };

  const { data, error } = await db.from('tasks').insert(record).select().single();
  if (error) throw new Error(`Supabase addTask failed: ${error.message}`);
  return data;
}

export async function updateTaskStatus(taskId, status) {
  const db = requireSupabase();
  const cleanId = String(taskId ?? '').trim();
  const safeStatus = status === 'completed' ? 'completed' : 'pending';

  const { data, error } = await db
    .from('tasks')
    .update({ status: safeStatus })
    .eq('id', cleanId)
    .select()
    .single();
  if (error) {
    if (error.code === 'PGRST116') return null;
    throw new Error(`Supabase updateTaskStatus failed: ${error.message}`);
  }
  return data;
}

export async function deleteTask(taskId) {
  const db = requireSupabase();
  const cleanId = String(taskId ?? '').trim();

  const { error, count } = await db
    .from('tasks')
    .delete({ count: 'exact' })
    .eq('id', cleanId);
  if (error) throw new Error(`Supabase deleteTask failed: ${error.message}`);
  return (count ?? 0) > 0;
}

// --- Global Memories (`zen_memories`) ---

function mapMemoryRow(row) {
  if (!row) return null;
  const text = row.content ?? row.fact ?? '';
  return {
    id: row.id,
    category: row.category || 'general',
    fact: text,
    content: text,
    importance: typeof row.importance === 'number' ? row.importance : 1,
    created_at: row.created_at || new Date().toISOString(),
    locked: row.category === 'system',
  };
}

export async function getMemories() {
  const db = requireSupabase();
  const { data, error } = await db
    .from('zen_memories')
    .select('*')
    .order('importance', { ascending: false })
    .order('created_at', { ascending: false })
    .limit(60);

  if (error) {
    throw new Error(`Supabase getMemories failed: ${error.message}`);
  }

  const mapped = (data ?? []).map(mapMemoryRow).filter(Boolean);
  return [CORE_PERSONA_MEMORY, ...mapped];
}

export async function addMemory({ category = 'general', fact, content, importance = 1 }) {
  const db = requireSupabase();
  const cleanContent = String(content ?? fact ?? '').trim().slice(0, 500);
  if (!cleanContent) throw new Error('Memory content is required.');

  const normalizedCategory = String(category ?? 'general').toLowerCase().trim();
  const safeCategory = VALID_CATEGORIES.has(normalizedCategory) ? normalizedCategory : 'general';
  const safeImportance = Number.isFinite(Number(importance)) ? Math.max(1, Math.min(10, Number(importance))) : 1;

  const { data, error } = await db
    .from('zen_memories')
    .insert({
      category: safeCategory,
      content: cleanContent,
      importance: safeImportance,
    })
    .select()
    .single();
  if (error) throw new Error(`Supabase addMemory failed: ${error.message}`);
  return mapMemoryRow(data);
}

export async function deleteMemory(memoryId) {
  const db = requireSupabase();
  const cleanId = String(memoryId ?? '').trim();

  if (cleanId === CORE_PERSONA_MEMORY.id || cleanId.startsWith('sys_')) {
    throw new Error('Core system personality memory is locked and cannot be erased.');
  }

  const { error, count } = await db
    .from('zen_memories')
    .delete({ count: 'exact' })
    .eq('id', cleanId);
  if (error) throw new Error(`Supabase deleteMemory failed: ${error.message}`);
  return (count ?? 0) > 0;
}

export async function searchMemories(query = '') {
  const db = requireSupabase();
  const cleanQuery = String(query ?? '').trim();

  let req = db
    .from('zen_memories')
    .select('*')
    .order('importance', { ascending: false })
    .order('created_at', { ascending: false })
    .limit(25);

  if (cleanQuery) {
    req = req.ilike('content', `%${cleanQuery}%`);
  }

  const { data, error } = await req;
  if (error) throw new Error(`Supabase searchMemories failed: ${error.message}`);
  return (data ?? []).map(mapMemoryRow).filter(Boolean);
}

export async function deleteMemoryByIdOrKeyword(idOrKeyword) {
  const db = requireSupabase();
  const clean = String(idOrKeyword ?? '').trim();
  if (!clean) throw new Error('id_or_keyword is required.');

  if (clean === CORE_PERSONA_MEMORY.id || clean.startsWith('sys_')) {
    throw new Error('Core system personality memory is locked and cannot be erased.');
  }

  const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(clean);
  if (isUuid) {
    const { data, error } = await db
      .from('zen_memories')
      .delete()
      .eq('id', clean)
      .select();
    if (error) throw new Error(`Supabase deleteMemoryByIdOrKeyword failed: ${error.message}`);
    const deleted = (data ?? []).map(mapMemoryRow).filter(Boolean);
    return { count: deleted.length, deleted };
  }

  const { data, error } = await db
    .from('zen_memories')
    .delete()
    .ilike('content', `%${clean}%`)
    .select();
  if (error) throw new Error(`Supabase deleteMemoryByIdOrKeyword failed: ${error.message}`);
  const deleted = (data ?? []).map(mapMemoryRow).filter(Boolean);
  return { count: deleted.length, deleted };
}

// --- Global Settings (`zen_settings`) ---

export async function getSettings() {
  const db = requireSupabase();
  const { data, error } = await db
    .from('zen_settings')
    .select('config, updated_at')
    .eq('id', 'default')
    .maybeSingle();
  if (error) {
    throw new Error(`Supabase getSettings failed: ${error.message}`);
  }
  if (data?.config && typeof data.config === 'object') {
    return {
      ...DEFAULT_ZEN_SETTINGS,
      ...data.config,
      updatedAt: data.updated_at || null,
    };
  }
  return { ...DEFAULT_ZEN_SETTINGS };
}

export async function saveSettings(configPatch = {}) {
  const db = requireSupabase();
  const current = await getSettings();
  const nextConfig = {
    ...DEFAULT_ZEN_SETTINGS,
    ...current,
    ...(configPatch && typeof configPatch === 'object' ? configPatch : {}),
  };
  delete nextConfig.updatedAt;

  if (typeof nextConfig.silenceTimeoutMs === 'number') {
    nextConfig.silenceTimeoutMs = Math.max(600, Math.min(5000, nextConfig.silenceTimeoutMs));
  }
  if (typeof nextConfig.reminderLeadSeconds === 'number') {
    nextConfig.reminderLeadSeconds = Math.max(0, Math.min(300, nextConfig.reminderLeadSeconds));
  }

  const nowIso = new Date().toISOString();
  const { error } = await db.from('zen_settings').upsert({
    id: 'default',
    config: nextConfig,
    updated_at: nowIso,
  });
  if (error) throw new Error(`Supabase saveSettings failed: ${error.message}`);

  return { ...nextConfig, updatedAt: nowIso };
}

export async function getSystemPrompt() {
  const db = requireSupabase();
  const { data, error } = await db
    .from('zen_settings')
    .select('config')
    .eq('id', 'system_prompt')
    .maybeSingle();
  if (error) {
    throw new Error(`Supabase getSystemPrompt failed: ${error.message}`);
  }
  const prompt = data?.config?.prompt;
  if (typeof prompt === 'string' && prompt.trim()) {
    return {
      prompt: prompt.trim(),
      isCustom: true,
      defaultPrompt: DEFAULT_SYSTEM_PROMPT,
    };
  }

  return {
    prompt: DEFAULT_SYSTEM_PROMPT,
    isCustom: false,
    defaultPrompt: DEFAULT_SYSTEM_PROMPT,
  };
}

export async function setSystemPrompt(promptText) {
  const db = requireSupabase();
  const clean = String(promptText ?? '').trim().slice(0, 4000);
  if (!clean || clean === DEFAULT_SYSTEM_PROMPT) {
    return resetSystemPrompt();
  }

  const { error } = await db.from('zen_settings').upsert({
    id: 'system_prompt',
    config: { prompt: clean },
    updated_at: new Date().toISOString(),
  });
  if (error) throw new Error(`Supabase setSystemPrompt failed: ${error.message}`);

  return {
    prompt: clean,
    isCustom: true,
    defaultPrompt: DEFAULT_SYSTEM_PROMPT,
  };
}

export async function resetSystemPrompt() {
  const db = requireSupabase();
  const { error } = await db.from('zen_settings').delete().eq('id', 'system_prompt');
  if (error) throw new Error(`Supabase resetSystemPrompt failed: ${error.message}`);

  return {
    prompt: DEFAULT_SYSTEM_PROMPT,
    isCustom: false,
    defaultPrompt: DEFAULT_SYSTEM_PROMPT,
  };
}

export async function getState() {
  const [tasks, memories, systemPromptInfo, settings] = await Promise.all([
    getTasks(),
    getMemories(),
    getSystemPrompt(),
    getSettings(),
  ]);
  const pendingTasks = tasks.filter((t) => t.status !== 'completed');
  const highPriorityPending = pendingTasks.filter((t) => t.priority === 'high');

  return {
    tasks,
    memories,
    settings,
    systemPrompt: systemPromptInfo.prompt,
    isCustomSystemPrompt: systemPromptInfo.isCustom,
    defaultSystemPrompt: systemPromptInfo.defaultPrompt,
    stats: {
      totalTasks: tasks.length,
      pendingTasks: pendingTasks.length,
      completedTasks: tasks.length - pendingTasks.length,
      highPriorityPending: highPriorityPending.length,
      totalMemories: memories.length,
    },
    meta: {
      storage: getStorageMode(),
      dbConfigured: isSupabaseEnabled,
      syncedAt: new Date().toISOString(),
    },
  };
}

// --- Auth Fallback Persistence (`zen_settings` id = 'claimed_passcode') ---

export function getClaimedPasscodeHash() {
  return null;
}

export function setClaimedPasscodeHash() {
  return false;
}

export async function loadClaimedPasscodeHash() {
  if (!supabase) return null;
  const { data, error } = await supabase
    .from('zen_settings')
    .select('config')
    .eq('id', 'claimed_passcode')
    .maybeSingle();
  const parsed = data?.config;
  if (!error && parsed?.salt && parsed?.derived) {
    return parsed;
  }
  return null;
}

export async function saveClaimedPasscodeHash(hashRecord) {
  const db = requireSupabase();
  const existing = await loadClaimedPasscodeHash();
  if (existing) return false;
  const { error } = await db.from('zen_settings').upsert({
    id: 'claimed_passcode',
    config: hashRecord,
    updated_at: new Date().toISOString(),
  });
  if (error) throw new Error(`Supabase saveClaimedPasscodeHash failed: ${error.message}`);
  return true;
}

// --- Guest Call Rooms (`zen_call_rooms`) ---

function mapCallRoomRow(row) {
  if (!row) return null;
  const messages = Array.isArray(row.messages) ? row.messages : [];
  const initialGreeting = messages[0]?.content || '';
  return {
    id: row.room_id,
    room_id: row.room_id,
    recipientName: row.recipient_name || 'Guest',
    recipientEmail: row.recipient_email || '',
    objective: row.purpose || '',
    purpose: row.purpose || '',
    initialGreeting,
    status: row.status || 'ringing',
    messages,
    transcript: messages,
    summary: row.summary || null,
    expiresAt: row.expires_at || null,
    updatedAt: row.updated_at || null,
  };
}

export async function createCallRoom({
  recipientName,
  recipientEmail,
  objective,
  initialGreeting = '',
}) {
  const db = requireSupabase();
  const roomId = `call_${crypto.randomBytes(5).toString('hex')}`;
  const now = Date.now();
  const nowIso = new Date(now).toISOString();
  const expiresIso = new Date(now + CALL_ROOM_TTL_MS).toISOString();

  const greetingText =
    String(initialGreeting ?? '').trim() ||
    `Hi ${String(recipientName ?? 'there').trim() || 'there'}, this is ZEN calling on behalf of K.`;

  const messages = [
    {
      role: 'assistant',
      content: greetingText,
      timestamp: nowIso,
    },
  ];

  const row = {
    room_id: roomId,
    recipient_name: String(recipientName ?? '').trim() || 'Guest',
    recipient_email: String(recipientEmail ?? '').trim(),
    purpose: String(objective ?? '').trim(),
    status: 'ringing',
    messages,
    summary: null,
    expires_at: expiresIso,
    updated_at: nowIso,
  };

  const { data, error } = await db.from('zen_call_rooms').insert(row).select().single();
  if (error) throw new Error(`Supabase createCallRoom failed: ${error.message}`);
  return mapCallRoomRow(data);
}

export async function getCallRoom(roomId) {
  const db = requireSupabase();
  const cleanId = String(roomId ?? '').trim();
  if (!cleanId) return null;

  const { data, error } = await db
    .from('zen_call_rooms')
    .select('*')
    .eq('room_id', cleanId)
    .maybeSingle();
  if (error) throw new Error(`Supabase getCallRoom failed: ${error.message}`);
  if (!data) return null;

  let row = data;
  const isExpired = Boolean(row.expires_at && Date.now() > Date.parse(row.expires_at));
  if (isExpired && row.status !== 'completed' && row.status !== 'expired') {
    const nowIso = new Date().toISOString();
    row = { ...row, status: 'expired', updated_at: nowIso };
    await db
      .from('zen_call_rooms')
      .update({ status: 'expired', updated_at: nowIso })
      .eq('room_id', cleanId);
  }

  return mapCallRoomRow(row);
}

export async function markCallRoomActive(roomId) {
  const db = requireSupabase();
  const cleanId = String(roomId ?? '').trim();
  const room = await getCallRoom(cleanId);
  if (!room) return null;
  if (room.status === 'expired' || room.status === 'completed') return room;

  const nowIso = new Date().toISOString();
  const { data, error } = await db
    .from('zen_call_rooms')
    .update({ status: 'active', updated_at: nowIso })
    .eq('room_id', cleanId)
    .select()
    .single();
  if (error) throw new Error(`Supabase markCallRoomActive failed: ${error.message}`);
  return mapCallRoomRow(data);
}

export async function appendCallTurn(roomId, { role, content }) {
  const db = requireSupabase();
  const cleanId = String(roomId ?? '').trim();
  const room = await getCallRoom(cleanId);
  if (!room) throw new Error('Call room not found.');
  if (room.status === 'expired') throw new Error('Call room has expired.');
  if (room.status === 'completed') throw new Error('Call room is already completed.');

  const cleanContent = String(content ?? '').trim();
  if (!cleanContent) return room;

  const nextMessages = [
    ...(Array.isArray(room.messages) ? room.messages : []),
    {
      role: role === 'assistant' ? 'assistant' : 'guest',
      content: cleanContent.slice(0, 2000),
      timestamp: new Date().toISOString(),
    },
  ];
  const nextStatus = role === 'guest' ? 'replied' : 'active';
  const nowIso = new Date().toISOString();

  const { data, error } = await db
    .from('zen_call_rooms')
    .update({
      messages: nextMessages,
      status: nextStatus,
      updated_at: nowIso,
    })
    .eq('room_id', cleanId)
    .select()
    .single();
  if (error) throw new Error(`Supabase appendCallTurn failed: ${error.message}`);
  return mapCallRoomRow(data);
}

export async function completeCallRoom(roomId, summary = null) {
  const db = requireSupabase();
  const cleanId = String(roomId ?? '').trim();
  const room = await getCallRoom(cleanId);
  if (!room) return null;

  const nowIso = new Date().toISOString();
  const cleanSummary = summary ? String(summary).trim().slice(0, 500) : room.summary;

  const { data, error } = await db
    .from('zen_call_rooms')
    .update({
      status: 'completed',
      summary: cleanSummary,
      updated_at: nowIso,
    })
    .eq('room_id', cleanId)
    .select()
    .single();
  if (error) throw new Error(`Supabase completeCallRoom failed: ${error.message}`);
  return mapCallRoomRow(data);
}

export async function getLatestCallRoom() {
  const db = requireSupabase();
  const { data, error } = await db
    .from('zen_call_rooms')
    .select('*')
    .order('updated_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw new Error(`Supabase getLatestCallRoom failed: ${error.message}`);
  return data ? mapCallRoomRow(data) : null;
}

export async function listCallRooms(roomId = '') {
  const db = requireSupabase();
  const cleanId = String(roomId ?? '').trim();
  if (cleanId) {
    const single = await getCallRoom(cleanId);
    return single ? [single] : [];
  }

  const { data, error } = await db
    .from('zen_call_rooms')
    .select('*')
    .order('updated_at', { ascending: false })
    .limit(10);
  if (error) throw new Error(`Supabase listCallRooms failed: ${error.message}`);
  return (data ?? []).map(mapCallRoomRow).filter(Boolean);
}

// --- Scheduled Reminders (`reminders`) ---

const VALID_RECURRENCES = new Set(['none', 'daily', 'weekdays']);

export async function createReminder({ title, message = '', target_at, recurrence = 'none' }) {
  const db = requireSupabase();
  const cleanTitle = String(title ?? '').trim().slice(0, 240);
  if (!cleanTitle) throw new Error('Reminder title is required.');

  const targetMs = Date.parse(String(target_at || ''));
  if (!Number.isFinite(targetMs)) {
    throw new Error('Valid ISO-8601 target_at timestamp is required.');
  }

  const settings = await getSettings();
  const leadSec = Number.isFinite(Number(settings?.reminderLeadSeconds))
    ? Math.max(0, Number(settings.reminderLeadSeconds))
    : 15;

  const dispatchMs = targetMs - leadSec * 1000;
  const normRecurrence = VALID_RECURRENCES.has(String(recurrence || '').toLowerCase())
    ? String(recurrence).toLowerCase()
    : 'none';

  const { data, error } = await db
    .from('reminders')
    .insert({
      title: cleanTitle,
      message: String(message || cleanTitle).trim().slice(0, 500),
      target_at: new Date(targetMs).toISOString(),
      dispatch_at: new Date(dispatchMs).toISOString(),
      recurrence: normRecurrence,
      status: 'pending',
    })
    .select()
    .single();

  if (error) throw new Error(`Supabase createReminder failed: ${error.message}`);
  return data;
}

export async function listReminders(status = 'pending') {
  const db = requireSupabase();
  let query = db.from('reminders').select('*').order('target_at', { ascending: true });
  if (status && status !== 'all') {
    query = query.eq('status', status);
  }
  const { data, error } = await query.limit(50);
  if (error) throw new Error(`Supabase listReminders failed: ${error.message}`);
  return data ?? [];
}

export async function cancelReminder(idOrTitle) {
  const db = requireSupabase();
  const clean = String(idOrTitle ?? '').trim();
  if (!clean) throw new Error('Reminder ID or title is required.');

  const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(clean);
  if (isUuid) {
    const { data, error } = await db
      .from('reminders')
      .update({ status: 'cancelled' })
      .eq('id', clean)
      .eq('status', 'pending')
      .select();
    if (error) throw new Error(`Supabase cancelReminder failed: ${error.message}`);
    return (data ?? []).length > 0;
  }

  const { data, error } = await db
    .from('reminders')
    .update({ status: 'cancelled' })
    .eq('status', 'pending')
    .ilike('title', `%${clean}%`)
    .select();
  if (error) throw new Error(`Supabase cancelReminder failed: ${error.message}`);
  return (data ?? []).length > 0;
}

export async function claimDueReminders() {
  const db = requireSupabase();
  const nowIso = new Date().toISOString();

  // Atomic update prevents duplicate webhook triggers across concurrent cron pings
  const { data, error } = await db
    .from('reminders')
    .update({ status: 'triggered', triggered_at: nowIso })
    .eq('status', 'pending')
    .lte('dispatch_at', nowIso)
    .select();

  if (error) throw new Error(`Supabase claimDueReminders failed: ${error.message}`);
  return data ?? [];
}

export async function scheduleNextRecurrence(reminder) {
  if (!reminder || (reminder.recurrence !== 'daily' && reminder.recurrence !== 'weekdays')) {
    return null;
  }

  const baseTarget = new Date(reminder.target_at);
  if (Number.isNaN(baseTarget.getTime())) return null;

  const nextTarget = new Date(baseTarget.getTime() + 24 * 60 * 60 * 1000);
  if (reminder.recurrence === 'weekdays') {
    const istOffsetMs = 5.5 * 60 * 60 * 1000;
    while (true) {
      const istDay = new Date(nextTarget.getTime() + istOffsetMs).getUTCDay();
      if (istDay !== 0 && istDay !== 6) break;
      nextTarget.setTime(nextTarget.getTime() + 24 * 60 * 60 * 1000);
    }
  }

  return createReminder({
    title: reminder.title,
    message: reminder.message || reminder.title,
    target_at: nextTarget.toISOString(),
    recurrence: reminder.recurrence,
  });
}

// --- Dual-Channel Dense Shorthand Memory (`zen_memory`) & Task Queue (`zen_tasks`) ---

export async function getZenMemoryIndex() {
  const db = requireSupabase();
  const { data, error } = await db
    .from('zen_memory')
    .select('category, version, updated_at')
    .order('category', { ascending: true });
  if (error) throw new Error(`Supabase getZenMemoryIndex failed: ${error.message}`);
  return data ?? [];
}

export async function getZenMemoryCategories(categories = ['identity', 'preferences', 'constraints']) {
  const db = requireSupabase();
  const cleanCats = (Array.isArray(categories) ? categories : [])
    .map((c) => String(c || '').trim())
    .filter(Boolean);
  if (cleanCats.length === 0) return [];

  const { data, error } = await db
    .from('zen_memory')
    .select('category, content, version, updated_at')
    .in('category', cleanCats);
  if (error) throw new Error(`Supabase getZenMemoryCategories failed: ${error.message}`);
  return data ?? [];
}

export async function upsertZenMemory({ category, patch }) {
  const db = requireSupabase();
  const cleanCategory = String(category ?? '').trim().toLowerCase().slice(0, 80);
  const cleanPatch = String(patch ?? '').trim().slice(0, 600);
  if (!cleanCategory || !cleanPatch) {
    throw new Error('category and patch are required for memory_update.');
  }

  const { data: existing } = await db
    .from('zen_memory')
    .select('content, version')
    .eq('category', cleanCategory)
    .maybeSingle();

  const nextVersion = existing ? Number(existing.version || 1) + 1 : 1;
  let mergedContent = cleanPatch;

  if (existing?.content && !cleanPatch.includes(existing.content)) {
    // Dense shorthand merge: preserve existing key=val tokens if patch is additive, capped to 800 chars
    const existingTokens = existing.content.split(';').map((s) => s.trim()).filter(Boolean);
    const patchTokens = cleanPatch.split(';').map((s) => s.trim()).filter(Boolean);
    const tokenMap = new Map();
    for (const tok of existingTokens) {
      const eq = tok.indexOf('=');
      if (eq > 0) tokenMap.set(tok.slice(0, eq).trim(), tok);
      else tokenMap.set(tok, tok);
    }
    for (const tok of patchTokens) {
      const eq = tok.indexOf('=');
      if (eq > 0) tokenMap.set(tok.slice(0, eq).trim(), tok);
      else tokenMap.set(tok, tok);
    }
    mergedContent = Array.from(tokenMap.values()).join('; ').slice(0, 800);
  }

  const { data, error } = await db
    .from('zen_memory')
    .upsert({
      category: cleanCategory,
      content: mergedContent,
      version: nextVersion,
      updated_at: new Date().toISOString(),
    })
    .select()
    .single();
  if (error) throw new Error(`Supabase upsertZenMemory failed: ${error.message}`);
  return data;
}

export async function queueZenTask({ target_device = 'cloud', action, payload = {} }) {
  const db = requireSupabase();
  const cleanDevice = target_device === 'windows' ? 'windows' : 'cloud';
  const cleanAction = String(action ?? '').trim().slice(0, 120);
  if (!cleanAction) throw new Error('action is required for task_queue.');

  const safePayload = payload && typeof payload === 'object' ? payload : { value: payload };
  const nowIso = new Date().toISOString();

  const { data, error } = await db
    .from('zen_tasks')
    .insert({
      target_device: cleanDevice,
      action: cleanAction,
      payload: safePayload,
      status: 'pending',
      created_at: nowIso,
      updated_at: nowIso,
    })
    .select()
    .single();
  if (error) throw new Error(`Supabase queueZenTask failed: ${error.message}`);
  return data;
}
