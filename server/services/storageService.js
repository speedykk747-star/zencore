import crypto from 'node:crypto';

/**
 * JARVIS Core — Modular Storage Service
 *
 * Currently backed by an in-memory store for zero-dependency portability.
 * Swap each method body with your database client (Supabase, Postgres, SQLite, etc.)
 * without touching any Express routes or tool handlers.
 *
 * Expected environment variables when wired:
 *   - process.env.DB_URL
 *   - process.env.DB_SERVICE_KEY
 */

// TODO: Wire Supabase here
// Example:
// import { createClient } from '@supabase/supabase-js';
// const supabase = process.env.DB_URL && process.env.DB_SERVICE_KEY
//   ? createClient(process.env.DB_URL, process.env.DB_SERVICE_KEY)
//   : null;

const VALID_PRIORITIES = new Set(['high', 'medium', 'low']);
const VALID_CATEGORIES = new Set(['preferences', 'work', 'personal', 'system', 'general']);

const todayIso = () => new Date().toISOString().slice(0, 10);
const tomorrowIso = () => {
  const d = new Date();
  d.setDate(d.getDate() + 1);
  return d.toISOString().slice(0, 10);
};

// In-memory state store (persists for the lifetime of the Node.js process)
const memoryStore = {
  tasks: [
    {
      id: 'tsk_seed_01',
      title: 'Configure production environment variables for deployment',
      priority: 'high',
      due_date: todayIso(),
      status: 'pending',
      created_at: new Date(Date.now() - 1000 * 60 * 95).toISOString(),
    },
    {
      id: 'tsk_seed_02',
      title: 'Connect Supabase client inside storageService.js',
      priority: 'medium',
      due_date: tomorrowIso(),
      status: 'pending',
      created_at: new Date(Date.now() - 1000 * 60 * 48).toISOString(),
    },
    {
      id: 'tsk_seed_03',
      title: 'Wire @google/genai function-calling adapter in aiBrainService.js',
      priority: 'medium',
      due_date: tomorrowIso(),
      status: 'pending',
      created_at: new Date(Date.now() - 1000 * 60 * 22).toISOString(),
    },
  ],
  memories: [
    {
      id: 'mem_seed_01',
      category: 'system',
      fact: 'JARVIS Core architecture is vendor-neutral and ready for GitHub export to Vercel or self-hosted Node.js.',
      created_at: new Date(Date.now() - 1000 * 60 * 120).toISOString(),
    },
    {
      id: 'mem_seed_02',
      category: 'preferences',
      fact: 'Prefer concise, structured daily briefings sorted by high-priority deadlines first.',
      created_at: new Date(Date.now() - 1000 * 60 * 60).toISOString(),
    },
  ],
  /**
   * Optional first-run fallback passcode hash used ONLY when process.env.APP_SECRET
   * is not configured in the runtime environment.
   */
  claimedPasscodeHash: null,
};

export function getStorageMode() {
  // TODO: Wire Supabase here — return 'supabase' when DB client is active
  return 'in-memory';
}

export async function getTasks() {
  // TODO: Wire Supabase here
  // const { data, error } = await supabase.from('tasks').select('*').order('created_at', { ascending: false });
  return [...memoryStore.tasks];
}

export async function addTask({ title, priority = 'medium', due_date = null }) {
  const cleanTitle = String(title ?? '').trim().slice(0, 240);
  if (!cleanTitle) {
    throw new Error('Task title is required.');
  }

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

  // TODO: Wire Supabase here
  // const { data, error } = await supabase.from('tasks').insert(record).select().single();
  memoryStore.tasks.unshift(record);
  return record;
}

export async function updateTaskStatus(taskId, status) {
  const cleanId = String(taskId ?? '').trim();
  const safeStatus = status === 'completed' ? 'completed' : 'pending';

  // TODO: Wire Supabase here
  // const { data, error } = await supabase.from('tasks').update({ status: safeStatus }).eq('id', cleanId).select().single();
  const target = memoryStore.tasks.find((t) => t.id === cleanId);
  if (!target) {
    return null;
  }
  target.status = safeStatus;
  return { ...target };
}

export async function deleteTask(taskId) {
  const cleanId = String(taskId ?? '').trim();

  // TODO: Wire Supabase here
  // const { error } = await supabase.from('tasks').delete().eq('id', cleanId);
  const index = memoryStore.tasks.findIndex((t) => t.id === cleanId);
  if (index === -1) {
    return false;
  }
  memoryStore.tasks.splice(index, 1);
  return true;
}

export async function getMemories() {
  // TODO: Wire Supabase here
  // const { data, error } = await supabase.from('memories').select('*').order('created_at', { ascending: false });
  return [...memoryStore.memories];
}

export async function addMemory({ category = 'general', fact }) {
  const cleanFact = String(fact ?? '').trim().slice(0, 500);
  if (!cleanFact) {
    throw new Error('Memory fact is required.');
  }

  const normalizedCategory = String(category ?? 'general').toLowerCase().trim();
  const safeCategory = VALID_CATEGORIES.has(normalizedCategory) ? normalizedCategory : 'general';

  const record = {
    id: `mem_${crypto.randomBytes(4).toString('hex')}`,
    category: safeCategory,
    fact: cleanFact,
    created_at: new Date().toISOString(),
  };

  // TODO: Wire Supabase here
  // const { data, error } = await supabase.from('memories').insert(record).select().single();
  memoryStore.memories.unshift(record);
  return record;
}

export async function deleteMemory(memoryId) {
  const cleanId = String(memoryId ?? '').trim();

  // TODO: Wire Supabase here
  // const { error } = await supabase.from('memories').delete().eq('id', cleanId);
  const index = memoryStore.memories.findIndex((m) => m.id === cleanId);
  if (index === -1) {
    return false;
  }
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
      dbConfigured: Boolean(process.env.DB_URL && process.env.DB_SERVICE_KEY),
      syncedAt: new Date().toISOString(),
    },
  };
}

export function getClaimedPasscodeHash() {
  // TODO: Wire Supabase here if persisting admin passcode hash in DB
  return memoryStore.claimedPasscodeHash;
}

export function setClaimedPasscodeHash(hashRecord) {
  // TODO: Wire Supabase here if persisting admin passcode hash in DB
  if (memoryStore.claimedPasscodeHash) {
    return false;
  }
  memoryStore.claimedPasscodeHash = hashRecord;
  return true;
}
