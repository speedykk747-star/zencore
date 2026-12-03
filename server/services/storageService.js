import crypto from 'node:crypto';
import { createClient } from '@supabase/supabase-js';

const VALID_PRIORITIES = new Set(['high', 'medium', 'low']);
const VALID_CATEGORIES = new Set(['preferences', 'work', 'personal', 'system', 'general']);

const dbUrl = process.env.DB_URL?.trim();
const dbKey = process.env.DB_SERVICE_KEY?.trim();
const isSupabaseEnabled = Boolean(
  dbUrl && dbKey && dbUrl.startsWith('http') && !dbKey.startsWith('stub')
);

const supabase = isSupabaseEnabled
  ? createClient(dbUrl, dbKey, { auth: { persistSession: false } })
  : null;

const CORE_PERSONA_MEMORY = {
  id: 'sys_persona_core',
  category: 'system',
  fact: 'PERSONA: Your name is ZEN. Address the user as K. You are calm, sharp, dryly witty, fiercely loyal, and concise. Keep replies crisp (1-3 short plain-text sentences without markdown bullets or asterisks so voice synthesis sounds natural), and act like a sharp co-pilot rather than a robotic form-filler.',
  created_at: '2026-01-01T00:00:00.000Z',
  locked: true,
};

export const DEFAULT_SYSTEM_PROMPT =
  'You are ZEN, a sharp, ultra-fast, loyal personal AI assistant built for K.';

const SYSTEM_PROMPT_RECORD_ID = 'sys_custom_prompt';
const CLAIMED_PASSCODE_RECORD_ID = 'sys_claimed_passcode';
const CALL_ROOM_ID_PREFIX = 'sys_call_';
const INTERNAL_SYSTEM_IDS = new Set([SYSTEM_PROMPT_RECORD_ID, CLAIMED_PASSCODE_RECORD_ID]);
const CALL_ROOM_TTL_MS = 30 * 60 * 1000; // 30 minutes

const memoryStore = {
  tasks: [],
  memories: [CORE_PERSONA_MEMORY],
  claimedPasscodeHash: null,
  customSystemPrompt: null,
  callRooms: new Map(),
};

function isInternalSystemRecord(id) {
  return INTERNAL_SYSTEM_IDS.has(id) || String(id || '').startsWith(CALL_ROOM_ID_PREFIX);
}

export function getStorageMode() {
  return supabase ? 'supabase' : 'in-memory';
}

export async function getTasks() {
  if (supabase) {
    try {
      const { data, error } = await supabase
        .from('tasks')
        .select('*')
        .order('created_at', { ascending: false });
      if (error) {
        console.error('Supabase getTasks error:', error);
        return [];
      }
      return data ?? [];
    } catch (err) {
      console.error('Unexpected getTasks crash:', err);
      return [];
    }
  }
  return [...memoryStore.tasks];
}

export async function addTask({ title, priority = 'medium', due_date = null }) {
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

  if (supabase) {
    const { data, error } = await supabase
      .from('tasks')
      .insert(record)
      .select()
      .single();
    if (error) throw new Error(`Supabase addTask failed: ${error.message}`);
    return data;
  }

  memoryStore.tasks.unshift(record);
  return record;
}

export async function updateTaskStatus(taskId, status) {
  const cleanId = String(taskId ?? '').trim();
  const safeStatus = status === 'completed' ? 'completed' : 'pending';

  if (supabase) {
    const { data, error } = await supabase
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

  const target = memoryStore.tasks.find((t) => t.id === cleanId);
  if (!target) return null;
  target.status = safeStatus;
  return { ...target };
}

export async function deleteTask(taskId) {
  const cleanId = String(taskId ?? '').trim();

  if (supabase) {
    const { error, count } = await supabase
      .from('tasks')
      .delete({ count: 'exact' })
      .eq('id', cleanId);
    if (error) throw new Error(`Supabase deleteTask failed: ${error.message}`);
    return (count ?? 0) > 0;
  }

  const index = memoryStore.tasks.findIndex((t) => t.id === cleanId);
  if (index === -1) return false;
  memoryStore.tasks.splice(index, 1);
  return true;
}

export async function getMemories() {
  if (supabase) {
    try {
      const { data, error } = await supabase
        .from('memories')
        .select('*')
        .order('created_at', { ascending: false });

      if (error) {
        console.error('Supabase getMemories error:', error);
        return [CORE_PERSONA_MEMORY];
      }

      const rows = (data ?? []).filter((m) => !isInternalSystemRecord(m.id));
      const hasCore = rows.some((m) => m.id === CORE_PERSONA_MEMORY.id);

      if (!hasCore) {
        const { error: upsertErr } = await supabase.from('memories').upsert({
          id: CORE_PERSONA_MEMORY.id,
          category: CORE_PERSONA_MEMORY.category,
          fact: CORE_PERSONA_MEMORY.fact,
        });
        if (upsertErr) console.error('Core persona seed warning:', upsertErr);
        return [CORE_PERSONA_MEMORY, ...rows];
      }

      return rows.map((m) =>
        m.id === CORE_PERSONA_MEMORY.id || m.category === 'system'
          ? { ...m, locked: true }
          : m
      );
    } catch (err) {
      console.error('Unexpected getMemories crash:', err);
      return [CORE_PERSONA_MEMORY];
    }
  }

  const hasCore = memoryStore.memories.some((m) => m.id === CORE_PERSONA_MEMORY.id);
  if (!hasCore) memoryStore.memories.unshift(CORE_PERSONA_MEMORY);
  return [...memoryStore.memories];
}

export async function addMemory({ category = 'general', fact }) {
  const cleanFact = String(fact ?? '').trim().slice(0, 500);
  if (!cleanFact) throw new Error('Memory fact is required.');

  const normalizedCategory = String(category ?? 'general').toLowerCase().trim();
  const safeCategory = VALID_CATEGORIES.has(normalizedCategory) ? normalizedCategory : 'general';

  const record = {
    id: `mem_${crypto.randomBytes(4).toString('hex')}`,
    category: safeCategory,
    fact: cleanFact,
    created_at: new Date().toISOString(),
  };

  if (supabase) {
    const { data, error } = await supabase
      .from('memories')
      .insert(record)
      .select()
      .single();
    if (error) throw new Error(`Supabase addMemory failed: ${error.message}`);
    return data;
  }

  memoryStore.memories.unshift(record);
  return record;
}

export async function deleteMemory(memoryId) {
  const cleanId = String(memoryId ?? '').trim();

  if (cleanId === CORE_PERSONA_MEMORY.id || cleanId.startsWith('sys_')) {
    throw new Error('Core system personality memory is locked and cannot be erased.');
  }

  if (supabase) {
    const { error, count } = await supabase
      .from('memories')
      .delete({ count: 'exact' })
      .eq('id', cleanId)
      .neq('category', 'system');
    if (error) throw new Error(`Supabase deleteMemory failed: ${error.message}`);
    return (count ?? 0) > 0;
  }

  const index = memoryStore.memories.findIndex(
    (m) => m.id === cleanId && m.category !== 'system'
  );
  if (index === -1) return false;
  memoryStore.memories.splice(index, 1);
  return true;
}

export async function getSystemPrompt() {
  if (supabase) {
    try {
      const { data, error } = await supabase
        .from('memories')
        .select('fact')
        .eq('id', SYSTEM_PROMPT_RECORD_ID)
        .maybeSingle();
      if (!error && data && typeof data.fact === 'string' && data.fact.trim()) {
        return {
          prompt: data.fact.trim(),
          isCustom: true,
          defaultPrompt: DEFAULT_SYSTEM_PROMPT,
        };
      }
    } catch (err) {
      console.error('Supabase getSystemPrompt error:', err);
    }
  }

  if (memoryStore.customSystemPrompt) {
    return {
      prompt: memoryStore.customSystemPrompt,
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
  const clean = String(promptText ?? '').trim().slice(0, 4000);
  if (!clean || clean === DEFAULT_SYSTEM_PROMPT) {
    return resetSystemPrompt();
  }

  if (supabase) {
    const { error } = await supabase.from('memories').upsert({
      id: SYSTEM_PROMPT_RECORD_ID,
      category: 'system',
      fact: clean,
    });
    if (error) throw new Error(`Supabase setSystemPrompt failed: ${error.message}`);
  }

  memoryStore.customSystemPrompt = clean;
  return {
    prompt: clean,
    isCustom: true,
    defaultPrompt: DEFAULT_SYSTEM_PROMPT,
  };
}

export async function resetSystemPrompt() {
  if (supabase) {
    const { error } = await supabase
      .from('memories')
      .delete()
      .eq('id', SYSTEM_PROMPT_RECORD_ID);
    if (error) throw new Error(`Supabase resetSystemPrompt failed: ${error.message}`);
  }

  memoryStore.customSystemPrompt = null;
  return {
    prompt: DEFAULT_SYSTEM_PROMPT,
    isCustom: false,
    defaultPrompt: DEFAULT_SYSTEM_PROMPT,
  };
}

export async function getState() {
  const [tasks, memories, systemPromptInfo] = await Promise.all([
    getTasks(),
    getMemories(),
    getSystemPrompt(),
  ]);
  const pendingTasks = tasks.filter((t) => t.status !== 'completed');
  const highPriorityPending = pendingTasks.filter((t) => t.priority === 'high');

  return {
    tasks,
    memories,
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

export function getClaimedPasscodeHash() {
  return memoryStore.claimedPasscodeHash;
}

export function setClaimedPasscodeHash(hashRecord) {
  if (memoryStore.claimedPasscodeHash) return false;
  memoryStore.claimedPasscodeHash = hashRecord;
  return true;
}

export async function loadClaimedPasscodeHash() {
  if (memoryStore.claimedPasscodeHash) return memoryStore.claimedPasscodeHash;
  if (supabase) {
    try {
      const { data, error } = await supabase
        .from('memories')
        .select('fact')
        .eq('id', CLAIMED_PASSCODE_RECORD_ID)
        .maybeSingle();
      if (!error && data && data.fact) {
        const parsed = JSON.parse(data.fact);
        if (parsed?.salt && parsed?.derived) {
          memoryStore.claimedPasscodeHash = parsed;
          return parsed;
        }
      }
    } catch {
      // Ignore parse/query errors
    }
  }
  return null;
}

export async function saveClaimedPasscodeHash(hashRecord) {
  const existing = await loadClaimedPasscodeHash();
  if (existing) return false;
  if (supabase) {
    const { error } = await supabase.from('memories').upsert({
      id: CLAIMED_PASSCODE_RECORD_ID,
      category: 'system',
      fact: JSON.stringify(hashRecord),
    });
    if (error) throw new Error(`Supabase saveClaimedPasscodeHash failed: ${error.message}`);
  }
  memoryStore.claimedPasscodeHash = hashRecord;
  return true;
}

// --- Temporary Guest Call Rooms (30-minute TTL) ---

function toCallRecordId(roomId) {
  return `${CALL_ROOM_ID_PREFIX}${roomId}`;
}

async function saveCallRoomRecord(room) {
  memoryStore.callRooms.set(room.id, room);
  if (supabase) {
    const { error } = await supabase.from('memories').upsert({
      id: toCallRecordId(room.id),
      category: 'system',
      fact: JSON.stringify(room),
    });
    if (error) throw new Error(`Supabase saveCallRoomRecord failed: ${error.message}`);
  }
  return room;
}

export async function createCallRoom({
  recipientName,
  recipientEmail,
  objective,
  initialGreeting = '',
}) {
  const roomId = `call_${crypto.randomBytes(5).toString('hex')}`;
  const now = Date.now();
  const room = {
    id: roomId,
    recipientName: String(recipientName ?? '').trim() || 'Guest',
    recipientEmail: String(recipientEmail ?? '').trim(),
    objective: String(objective ?? '').trim(),
    initialGreeting:
      String(initialGreeting ?? '').trim() ||
      `Hi ${String(recipientName ?? 'there').trim() || 'there'}, this is ZEN calling on behalf of K.`,
    status: 'active',
    transcript: [],
    summary: null,
    createdAt: new Date(now).toISOString(),
    expiresAt: new Date(now + CALL_ROOM_TTL_MS).toISOString(),
    completedAt: null,
  };

  if (room.initialGreeting) {
    room.transcript.push({
      role: 'assistant',
      content: room.initialGreeting,
      timestamp: room.createdAt,
    });
  }

  return saveCallRoomRecord(room);
}

export async function getCallRoom(roomId) {
  const cleanId = String(roomId ?? '').trim();
  if (!cleanId) return null;

  let room = memoryStore.callRooms.get(cleanId) || null;
  if (!room && supabase) {
    try {
      const { data, error } = await supabase
        .from('memories')
        .select('fact')
        .eq('id', toCallRecordId(cleanId))
        .maybeSingle();
      if (!error && data?.fact) {
        room = JSON.parse(data.fact);
        memoryStore.callRooms.set(cleanId, room);
      }
    } catch (err) {
      console.error('Supabase getCallRoom error:', err);
      return null;
    }
  }

  if (!room) return null;

  const isExpired = Boolean(room.expiresAt && Date.now() > Date.parse(room.expiresAt));
  if (isExpired && room.status === 'active') {
    room = { ...room, status: 'expired' };
    await saveCallRoomRecord(room).catch(() => {});
  }

  return room;
}

export async function appendCallTurn(roomId, { role, content }) {
  const room = await getCallRoom(roomId);
  if (!room) throw new Error('Call room not found.');
  if (room.status === 'expired') throw new Error('Call room has expired.');
  if (room.status === 'completed') throw new Error('Call room is already completed.');

  const cleanContent = String(content ?? '').trim();
  if (!cleanContent) return room;

  const updated = {
    ...room,
    transcript: [
      ...(Array.isArray(room.transcript) ? room.transcript : []),
      {
        role: role === 'assistant' ? 'assistant' : 'guest',
        content: cleanContent.slice(0, 2000),
        timestamp: new Date().toISOString(),
      },
    ],
  };

  return saveCallRoomRecord(updated);
}

export async function completeCallRoom(roomId, summary = null) {
  const room = await getCallRoom(roomId);
  if (!room) return null;

  const updated = {
    ...room,
    status: 'completed',
    summary: summary ? String(summary).trim().slice(0, 500) : room.summary,
    completedAt: new Date().toISOString(),
  };

  return saveCallRoomRecord(updated);
}
