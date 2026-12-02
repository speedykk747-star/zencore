import { useMemo, useState } from 'react';
import { Check, RefreshCw, Search, Trash2 } from 'lucide-react';
import type { MemoryCategory, StateSnapshot, TaskStatus } from '../types/jarvis';

interface DataDrawerProps {
  state: StateSnapshot | null;
  isLoading: boolean;
  error: string | null;
  highlightedIds: Set<string>;
  onRefresh: () => void;
  onToggleTask: (taskId: string, nextStatus: TaskStatus) => Promise<void>;
  onDeleteTask: (taskId: string) => Promise<void>;
  onDeleteMemory: (memoryId: string) => Promise<void>;
}

type DrawerTab = 'tasks' | 'memories';
type TaskFilter = 'all' | 'pending' | 'completed';

function formatShortDate(iso: string): string {
  try {
    return new Date(iso).toLocaleString([], {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });
  } catch {
    return iso;
  }
}

export function DataDrawer({
  state,
  isLoading,
  error,
  highlightedIds,
  onRefresh,
  onToggleTask,
  onDeleteTask,
  onDeleteMemory,
}: DataDrawerProps) {
  const [activeTab, setActiveTab] = useState<DrawerTab>('tasks');
  const [taskFilter, setTaskFilter] = useState<TaskFilter>('all');
  const [memoryCategory, setMemoryCategory] = useState<'all' | MemoryCategory>('all');
  const [memoryQuery, setMemoryQuery] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);

  const tasks = state?.tasks ?? [];
  const memories = state?.memories ?? [];

  const filteredTasks = useMemo(() => {
    if (taskFilter === 'all') return tasks;
    return tasks.filter((t) => t.status === taskFilter);
  }, [tasks, taskFilter]);

  const filteredMemories = useMemo(() => {
    const q = memoryQuery.trim().toLowerCase();
    return memories.filter((m) => {
      if (memoryCategory !== 'all' && m.category !== memoryCategory) return false;
      if (q && !m.fact.toLowerCase().includes(q) && !m.category.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [memories, memoryCategory, memoryQuery]);

  async function handleToggle(taskId: string, current: TaskStatus) {
    setBusyId(taskId);
    try {
      await onToggleTask(taskId, current === 'completed' ? 'pending' : 'completed');
    } finally {
      setBusyId(null);
    }
  }

  async function handleDeleteTask(taskId: string) {
    setBusyId(taskId);
    try {
      await onDeleteTask(taskId);
    } finally {
      setBusyId(null);
    }
  }

  async function handleDeleteMemory(memoryId: string) {
    setBusyId(memoryId);
    try {
      await onDeleteMemory(memoryId);
    } finally {
      setBusyId(null);
    }
  }

  return (
    <aside
      aria-label="Live State Inspector"
      className="flex min-h-0 flex-1 lg:flex-none lg:w-[400px] xl:w-[440px] flex-col border-t lg:border-t-0 lg:border-l border-slate-800/80 bg-[#0B111E]"
    >
      {/* Inspector Header + Segmented Tabs */}
      <div className="shrink-0 border-b border-slate-800/80 px-4 py-3">
        <div className="flex items-center justify-between gap-2">
          <div
            role="tablist"
            aria-label="State Inspector Views"
            className="flex items-center gap-1 rounded-lg bg-[#090D16] p-1 border border-slate-800/90"
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'tasks'}
              onClick={() => setActiveTab('tasks')}
              className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-cyan-400 ${
                activeTab === 'tasks'
                  ? 'bg-slate-800 text-cyan-200'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              Tasks <span className="ml-1 font-mono tabular-nums text-[11px] opacity-80">({tasks.length})</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'memories'}
              onClick={() => setActiveTab('memories')}
              className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-cyan-400 ${
                activeTab === 'memories'
                  ? 'bg-slate-800 text-emerald-300'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              Memories <span className="ml-1 font-mono tabular-nums text-[11px] opacity-80">({memories.length})</span>
            </button>
          </div>

          <button
            type="button"
            onClick={onRefresh}
            disabled={isLoading}
            title="Sync /api/state"
            aria-label="Refresh state"
            className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-slate-800 bg-[#090D16] text-slate-400 transition-colors hover:border-slate-700 hover:text-cyan-300 focus-visible:outline-2 focus-visible:outline-cyan-400 disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${isLoading ? 'animate-spin' : ''}`} aria-hidden="true" />
          </button>
        </div>

        {/* Summary Metrics Strip */}
        <div className="mt-3 flex items-center justify-between font-mono text-[11px] tabular-nums text-slate-400">
          <span>
            PENDING <strong className="text-slate-100">{state?.stats.pendingTasks ?? 0}</strong>
          </span>
          <span className="text-slate-700" aria-hidden="true">·</span>
          <span>
            HIGH <strong className="text-amber-400">{state?.stats.highPriorityPending ?? 0}</strong>
          </span>
          <span className="text-slate-700" aria-hidden="true">·</span>
          <span>
            MEMORIES <strong className="text-emerald-400">{state?.stats.totalMemories ?? 0}</strong>
          </span>
        </div>
      </div>

      {/* Filter Bar */}
      <div className="shrink-0 border-b border-slate-800/70 px-4 py-2.5 bg-[#0A0F1B]">
        {activeTab === 'tasks' ? (
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1">
              {(['all', 'pending', 'completed'] as const).map((filterKey) => (
                <button
                  key={filterKey}
                  type="button"
                  onClick={() => setTaskFilter(filterKey)}
                  className={`rounded-md px-2.5 py-1 text-xs capitalize transition-colors whitespace-nowrap shrink-0 ${
                    taskFilter === filterKey
                      ? 'bg-cyan-500/15 text-cyan-200 font-medium'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {filterKey}
                </button>
              ))}
            </div>
            <span className="font-mono text-[10px] text-slate-500">GET /api/state</span>
          </div>
        ) : (
          <div className="space-y-2">
            <div className="relative">
              <Search
                className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-500"
                aria-hidden="true"
              />
              <input
                type="text"
                value={memoryQuery}
                onChange={(e) => setMemoryQuery(e.target.value)}
                placeholder="Filter memories…"
                aria-label="Filter memories"
                className="h-8 w-full rounded-md border border-slate-800 bg-[#090D16] pl-8 pr-3 text-xs text-slate-200 placeholder:text-slate-500 focus:border-cyan-400 focus:outline-none"
              />
            </div>
            <div className="flex items-center gap-1 overflow-x-auto pb-0.5">
              {(['all', 'preferences', 'work', 'personal', 'system', 'general'] as const).map(
                (cat) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setMemoryCategory(cat)}
                    className={`rounded-md px-2 py-1 text-[11px] capitalize transition-colors whitespace-nowrap shrink-0 ${
                      memoryCategory === cat
                        ? 'bg-emerald-500/15 text-emerald-300 font-medium'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {cat}
                  </button>
                ),
              )}
            </div>
          </div>
        )}
      </div>

      {/* Live Data List */}
      <div className="flex-1 overflow-y-auto px-4 py-3">
        {error && (
          <div className="mb-3 rounded-lg border border-rose-500/35 bg-rose-500/10 p-3 text-xs text-rose-200">
            <p>{error}</p>
            <button
              type="button"
              onClick={onRefresh}
              className="mt-2 font-mono text-[11px] underline hover:text-white"
            >
              Retry sync
            </button>
          </div>
        )}

        {isLoading && !state ? (
          <div className="space-y-2.5">
            {[0, 1, 2].map((idx) => (
              <div
                key={idx}
                className="h-16 animate-pulse rounded-lg border border-slate-800/70 bg-slate-900/50"
              />
            ))}
          </div>
        ) : activeTab === 'tasks' ? (
          filteredTasks.length === 0 ? (
            <div className="rounded-lg border border-dashed border-slate-800 px-4 py-8 text-center">
              <p className="text-xs font-medium text-slate-300">No tasks in this view</p>
              <p className="mt-1 text-xs text-slate-500">
                Ask JARVIS to create a task (e.g. &ldquo;Create a high priority task to ship v1 tomorrow&rdquo;).
              </p>
            </div>
          ) : (
            <ul className="divide-y divide-slate-800/70">
              {filteredTasks.map((task) => {
                const isDone = task.status === 'completed';
                const isNew = highlightedIds.has(task.id);
                const priorityColor =
                  task.priority === 'high'
                    ? 'text-amber-400'
                    : task.priority === 'medium'
                      ? 'text-cyan-300'
                      : 'text-slate-400';

                return (
                  <li
                    key={task.id}
                    className={`group flex items-start gap-3 py-3 transition-colors ${
                      isNew ? 'bg-cyan-500/8 -mx-2 px-2 rounded-md' : ''
                    }`}
                  >
                    <button
                      type="button"
                      disabled={busyId === task.id}
                      onClick={() => void handleToggle(task.id, task.status)}
                      aria-label={isDone ? 'Mark task pending' : 'Mark task completed'}
                      className={`mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded border transition-colors focus-visible:outline-2 focus-visible:outline-cyan-400 ${
                        isDone
                          ? 'border-emerald-500 bg-emerald-500/20 text-emerald-300'
                          : 'border-slate-600 hover:border-cyan-400'
                      }`}
                    >
                      {isDone && <Check className="h-3 w-3" aria-hidden="true" />}
                    </button>

                    <div className="min-w-0 flex-1">
                      <p
                        className={`text-sm leading-snug break-words ${
                          isDone ? 'line-through text-slate-500' : 'text-slate-100'
                        }`}
                      >
                        {task.title}
                      </p>
                      <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 font-mono text-[11px] tabular-nums text-slate-500">
                        <span className={`font-medium uppercase ${priorityColor}`}>
                          {task.priority}
                        </span>
                        {task.due_date && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span>due {task.due_date}</span>
                          </>
                        )}
                        <span aria-hidden="true">·</span>
                        <span>{task.id}</span>
                      </div>
                    </div>

                    <button
                      type="button"
                      disabled={busyId === task.id}
                      onClick={() => void handleDeleteTask(task.id)}
                      aria-label={`Delete task ${task.title}`}
                      className="rounded p-1 text-slate-600 opacity-70 transition-colors hover:bg-slate-800 hover:text-rose-400 hover:opacity-100 focus-visible:opacity-100 focus-visible:outline-2 focus-visible:outline-cyan-400"
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  </li>
                );
              })}
            </ul>
          )
        ) : filteredMemories.length === 0 ? (
          <div className="rounded-lg border border-dashed border-slate-800 px-4 py-8 text-center">
            <p className="text-xs font-medium text-slate-300">No memories matched</p>
            <p className="mt-1 text-xs text-slate-500">
              Ask JARVIS to remember a preference or operational fact to populate storage.
            </p>
          </div>
        ) : (
          <ul className="divide-y divide-slate-800/70">
            {filteredMemories.map((mem) => {
              const isNew = highlightedIds.has(mem.id);
              return (
                <li
                  key={mem.id}
                  className={`group flex items-start gap-3 py-3 transition-colors ${
                    isNew ? 'bg-emerald-500/8 -mx-2 px-2 rounded-md' : ''
                  }`}
                >
                  <div className="min-w-0 flex-1">
                    <div className="mb-1 flex items-center gap-2 font-mono text-[11px] tabular-nums text-slate-500">
                      <span className="font-medium uppercase text-emerald-400">
                        {mem.category}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>{formatShortDate(mem.created_at)}</span>
                    </div>
                    <p className="text-sm leading-relaxed text-slate-200 break-words">
                      {mem.fact}
                    </p>
                  </div>

                  <button
                    type="button"
                    disabled={busyId === mem.id}
                    onClick={() => void handleDeleteMemory(mem.id)}
                    aria-label="Delete memory"
                    className="rounded p-1 text-slate-600 opacity-70 transition-colors hover:bg-slate-800 hover:text-rose-400 hover:opacity-100 focus-visible:opacity-100 focus-visible:outline-2 focus-visible:outline-cyan-400"
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {/* Adapter Footer Info */}
      <div className="shrink-0 border-t border-slate-800/80 px-4 py-2.5 font-mono text-[10px] text-slate-500 flex items-center justify-between gap-2">
        <span className="truncate">
          STORE: {state?.meta.storage ?? 'in-memory'}
        </span>
        <span className="tabular-nums shrink-0">
          {state?.meta.syncedAt ? `SYNCED ${formatShortDate(state.meta.syncedAt)}` : 'STANDBY'}
        </span>
      </div>
    </aside>
  );
}
