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

const memoryStore = {
  tasks: [],
  memories: [],
  claimedPasscodeHash: null,
};

export function getStorageMode() {
  return supabase ? 'supabase' : 'in-memory';
}

export async function getTasks() {
  if (supabase) {
    const { data, error } = await supabase
      .from('tasks')
      .select('*')
      .order('created_at', { ascending: false });
    if (error) throw new Error(`Supabase getTasks failed: ${error.message}`);
    return data ?? [];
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
    const { data, error } = await supabase
      .from('memories')
      .select('*')
      .order('created_at', { ascending: false });
    if (error) throw new Error(`Supabase getMemories failed: ${error.message}`);
    return data ?? [];
  }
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

  if (supabase) {
    const { error, count } = await supabase
      .from('memories')
      .delete({ count: 'exact' })
      .eq('id', cleanId);
    if (error) throw new Error(`Supabase deleteMemory failed: ${error.message}`);
    return (count ?? 0) > 0;
  }

  const index = memoryStore.memories.findIndex((m) => m.id === cleanId);
  if (index === -1) return false;
  memoryStore.memories.splice(index, 1);
  return true;
}

export async function getState() {
  const [tasks, memories] = await Promise.all([getTasks(), getMemories()]);
  const pendingTasks = tasks.filter((t) => t.status !== 'completed');
  const highPriorityPending = pendingTasks.filter((t) => t.priority === 'high');

  return {
    tasks,
    memories,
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
