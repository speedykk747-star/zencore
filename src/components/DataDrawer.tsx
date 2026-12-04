import { useEffect, useMemo, useState } from 'react';
import { BellRing, Check, Copy, Lock, RefreshCw, RotateCcw, Save, Search, Trash2, X } from 'lucide-react';
import type {
  FrontendSettings,
  MemoryCategory,
  StateSnapshot,
  TaskStatus,
  ViewMode,
} from '../types/zen';

interface DataDrawerProps {
  isOpen: boolean;
  requestedTab?: 'memories' | 'tasks' | 'settings' | null;
  onClose: () => void;
  state: StateSnapshot | null;
  isLoading: boolean;
  error: string | null;
  highlightedIds: Set<string>;
  settings: FrontendSettings;
  appUrl?: string;
  onUpdateSettings: (patch: Partial<FrontendSettings>) => void;
  onTestMacrodroidRing: (webhookUrl?: string) => Promise<void>;
  onSaveSystemPrompt: (prompt: string) => Promise<void>;
  onResetSystemPrompt: () => Promise<void>;
  onRefresh: () => void;
  onToggleTask: (taskId: string, nextStatus: TaskStatus) => Promise<void>;
  onDeleteTask: (taskId: string) => Promise<void>;
  onDeleteMemory: (memoryId: string) => Promise<void>;
}

type DrawerTab = 'memories' | 'tasks' | 'settings';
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
  isOpen,
  requestedTab,
  onClose,
  state,
  isLoading,
  error,
  highlightedIds,
  settings,
  appUrl,
  onUpdateSettings,
  onTestMacrodroidRing,
  onSaveSystemPrompt,
  onResetSystemPrompt,
  onRefresh,
  onToggleTask,
  onDeleteTask,
  onDeleteMemory,
}: DataDrawerProps) {
  const [activeTab, setActiveTab] = useState<DrawerTab>('memories');

  useEffect(() => {
    if (requestedTab) {
      setActiveTab(requestedTab);
    }
  }, [requestedTab]);
  const [taskFilter, setTaskFilter] = useState<TaskFilter>('pending');
  const [memoryCategory, setMemoryCategory] = useState<'all' | MemoryCategory>('all');
  const [memoryQuery, setMemoryQuery] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);

  // Live System Prompt editor state
  const [promptDraft, setPromptDraft] = useState(state?.systemPrompt ?? '');
  const [promptSaving, setPromptSaving] = useState(false);
  const [promptFeedback, setPromptFeedback] = useState<string | null>(null);
  const [ringStatus, setRingStatus] = useState<string | null>(null);
  const [ringTesting, setRingTesting] = useState(false);
  const [cronCopied, setCronCopied] = useState(false);

  const resolvedOrigin =
    appUrl || (typeof window !== 'undefined' ? window.location.origin : '');
  const cronPingerUrl = `${resolvedOrigin}/api/cron/check-reminders?secret=YOUR_APP_SECRET`;

  // Available speechSynthesis voices
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);

  useEffect(() => {
    if (typeof state?.systemPrompt === 'string') {
      setPromptDraft(state.systemPrompt);
    }
  }, [state?.systemPrompt]);

  useEffect(() => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    const loadVoices = () => {
      setVoices(window.speechSynthesis.getVoices());
    };
    loadVoices();
    window.speechSynthesis.addEventListener('voiceschanged', loadVoices);
    return () => {
      window.speechSynthesis.removeEventListener('voiceschanged', loadVoices);
    };
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  const tasks = state?.tasks ?? [];
  const memories = state?.memories ?? [];

  const filteredTasks = useMemo(() => {
    if (taskFilter === 'all') return tasks;
    return tasks.filter((t) => t.status === taskFilter);
  }, [tasks, taskFilter]);

  const { coreMemories, savedMemories } = useMemo(() => {
    const q = memoryQuery.trim().toLowerCase();
    const matches = memories.filter((m) => {
      if (memoryCategory !== 'all' && m.category !== memoryCategory) return false;
      if (q && !m.fact.toLowerCase().includes(q) && !m.category.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });

    return {
      coreMemories: matches.filter((m) => m.category === 'system' || m.locked),
      savedMemories: matches.filter((m) => m.category !== 'system' && !m.locked),
    };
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

  async function handleSavePrompt() {
    setPromptSaving(true);
    setPromptFeedback(null);
    try {
      await onSaveSystemPrompt(promptDraft);
      setPromptFeedback('SAVED TO DB');
      window.setTimeout(() => setPromptFeedback(null), 2500);
    } catch (err) {
      setPromptFeedback(err instanceof Error ? err.message : 'SAVE FAILED');
    } finally {
      setPromptSaving(false);
    }
  }

  async function handleResetPrompt() {
    setPromptSaving(true);
    setPromptFeedback(null);
    try {
      await onResetSystemPrompt();
      setPromptFeedback('RESET TO DEFAULT');
      window.setTimeout(() => setPromptFeedback(null), 2500);
    } catch (err) {
      setPromptFeedback(err instanceof Error ? err.message : 'RESET FAILED');
    } finally {
      setPromptSaving(false);
    }
  }

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-40 flex justify-end">
      {/* Backdrop */}
      <div
        aria-hidden="true"
        onClick={onClose}
        className="fixed inset-0 bg-black/75 backdrop-blur-[2px] transition-opacity"
      />

      {/* Slide-over Panel */}
      <aside
        aria-label="System Panel"
        className="relative z-50 flex h-full w-full max-w-[440px] flex-col border-l border-zinc-800 bg-black text-zinc-100 shadow-2xl"
      >
        {/* Header + Tabs */}
        <div className="shrink-0 border-b border-zinc-800/90 px-4 py-3">
          <div className="flex items-center justify-between gap-2">
            <div
              role="tablist"
              aria-label="Panel Sections"
              className="flex items-center gap-1 border border-zinc-800 bg-zinc-950 p-0.5 font-mono text-[11px] uppercase"
            >
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'memories'}
                onClick={() => setActiveTab('memories')}
                className={`px-2.5 py-1.5 transition-colors whitespace-nowrap ${
                  activeTab === 'memories'
                    ? 'bg-zinc-800 text-white'
                    : 'text-zinc-500 hover:text-zinc-200'
                }`}
              >
                MEMORIES ({memories.length})
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'tasks'}
                onClick={() => setActiveTab('tasks')}
                className={`px-2.5 py-1.5 transition-colors whitespace-nowrap ${
                  activeTab === 'tasks'
                    ? 'bg-zinc-800 text-white'
                    : 'text-zinc-500 hover:text-zinc-200'
                }`}
              >
                TASKS ({state?.stats.pendingTasks ?? 0})
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'settings'}
                onClick={() => setActiveTab('settings')}
                className={`px-2.5 py-1.5 transition-colors whitespace-nowrap ${
                  activeTab === 'settings'
                    ? 'bg-zinc-800 text-white'
                    : 'text-zinc-500 hover:text-zinc-200'
                }`}
              >
                SETTINGS
              </button>
            </div>

            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={onRefresh}
                disabled={isLoading}
                title="Sync state"
                aria-label="Refresh state"
                className="inline-flex h-8 w-8 items-center justify-center border border-zinc-800 bg-zinc-950 text-zinc-400 transition-colors hover:border-zinc-600 hover:text-white disabled:opacity-40"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${isLoading ? 'animate-spin' : ''}`} />
              </button>
              <button
                type="button"
                onClick={onClose}
                title="Close panel"
                aria-label="Close panel"
                className="inline-flex h-8 w-8 items-center justify-center border border-zinc-800 bg-zinc-950 text-zinc-400 transition-colors hover:border-zinc-600 hover:text-white"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        </div>

        {/* Sub-filter bar for Tasks & Memories */}
        {activeTab !== 'settings' && (
          <div className="shrink-0 border-b border-zinc-900 bg-zinc-950/60 px-4 py-2.5">
            {activeTab === 'tasks' ? (
              <div className="flex items-center justify-between gap-2 font-mono text-[11px] uppercase">
                <div className="flex items-center gap-1">
                  {(['pending', 'completed', 'all'] as const).map((filterKey) => (
                    <button
                      key={filterKey}
                      type="button"
                      onClick={() => setTaskFilter(filterKey)}
                      className={`px-2.5 py-1 transition-colors ${
                        taskFilter === filterKey
                          ? 'bg-zinc-800 text-white'
                          : 'text-zinc-500 hover:text-zinc-200'
                      }`}
                    >
                      {filterKey}
                    </button>
                  ))}
                </div>
                <span className="text-[10px] text-zinc-600 tabular-nums">
                  {state?.stats.highPriorityPending ?? 0} HIGH
                </span>
              </div>
            ) : (
              <div className="space-y-2">
                <div className="relative">
                  <Search
                    className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-600"
                    aria-hidden="true"
                  />
                  <input
                    type="text"
                    value={memoryQuery}
                    onChange={(e) => setMemoryQuery(e.target.value)}
                    placeholder="Filter memories…"
                    aria-label="Filter memories"
                    className="h-8 w-full border border-zinc-800 bg-black pl-8 pr-3 text-xs text-zinc-200 placeholder:text-zinc-600 focus:border-zinc-500 focus:outline-none"
                  />
                </div>
                <div className="flex items-center gap-1 overflow-x-auto pb-0.5 font-mono text-[10px] uppercase">
                  {(['all', 'system', 'preferences', 'work', 'personal', 'general'] as const).map(
                    (cat) => (
                      <button
                        key={cat}
                        type="button"
                        onClick={() => setMemoryCategory(cat)}
                        className={`px-2 py-1 transition-colors whitespace-nowrap shrink-0 ${
                          memoryCategory === cat
                            ? 'bg-zinc-800 text-white'
                            : 'text-zinc-500 hover:text-zinc-200'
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
        )}

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-4 py-4">
          {error && (
            <div className="mb-3 border border-zinc-700 bg-zinc-950 p-3 font-mono text-xs text-zinc-300">
              <p>{error}</p>
              <button
                type="button"
                onClick={onRefresh}
                className="mt-2 underline hover:text-white"
              >
                Retry sync
              </button>
            </div>
          )}

          {activeTab === 'memories' && (
            <div className="space-y-6">
              {/* Core / System Memories */}
              {coreMemories.length > 0 && (
                <section aria-label="Core System Memories">
                  <div className="mb-2 flex items-center justify-between border-b border-zinc-800 pb-1.5 font-mono text-[10px] tracking-widest uppercase text-zinc-400">
                    <span className="flex items-center gap-1.5">
                      <Lock className="h-3 w-3 text-zinc-500" />
                      CORE SYSTEM MEMORIES
                    </span>
                    <span className="text-zinc-600">{coreMemories.length}</span>
                  </div>
                  <ul className="space-y-2">
                    {coreMemories.map((mem) => (
                      <li
                        key={mem.id}
                        className="border border-zinc-800/80 bg-zinc-950/70 p-3"
                      >
                        <div className="mb-1 flex items-center justify-between font-mono text-[10px] uppercase text-zinc-500">
                          <span className="text-zinc-300">SYSTEM // LOCKED</span>
                          <span>{mem.id}</span>
                        </div>
                        <p className="text-xs leading-relaxed text-zinc-300 break-words">
                          {mem.fact}
                        </p>
                      </li>
                    ))}
                  </ul>
                </section>
              )}

              {/* Saved Memories */}
              <section aria-label="Saved Memories">
                <div className="mb-2 flex items-center justify-between border-b border-zinc-800 pb-1.5 font-mono text-[10px] tracking-widest uppercase text-zinc-400">
                  <span>SAVED MEMORIES</span>
                  <span className="text-zinc-600">{savedMemories.length}</span>
                </div>

                {savedMemories.length === 0 ? (
                  <div className="border border-dashed border-zinc-800 px-4 py-6 text-center">
                    <p className="font-mono text-xs text-zinc-400">No saved memories</p>
                    <p className="mt-1 text-xs text-zinc-600">
                      Ask ZEN to remember a preference or operational fact.
                    </p>
                  </div>
                ) : (
                  <ul className="divide-y divide-zinc-900">
                    {savedMemories.map((mem) => {
                      const isNew = highlightedIds.has(mem.id);
                      return (
                        <li
                          key={mem.id}
                          className={`group flex items-start gap-3 py-3 transition-colors ${
                            isNew ? 'bg-zinc-900 -mx-2 px-2' : ''
                          }`}
                        >
                          <div className="min-w-0 flex-1">
                            <div className="mb-1 flex items-center gap-2 font-mono text-[10px] uppercase tabular-nums text-zinc-500">
                              <span className="text-zinc-300">{mem.category}</span>
                              <span>·</span>
                              <span>{formatShortDate(mem.created_at)}</span>
                            </div>
                            <p className="text-sm leading-relaxed text-zinc-200 break-words">
                              {mem.fact}
                            </p>
                          </div>

                          <button
                            type="button"
                            disabled={busyId === mem.id}
                            onClick={() => void handleDeleteMemory(mem.id)}
                            aria-label="Delete memory"
                            className="p-1 text-zinc-600 transition-colors hover:text-zinc-200"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </section>
            </div>
          )}

          {activeTab === 'tasks' && (
            filteredTasks.length === 0 ? (
              <div className="border border-dashed border-zinc-800 px-4 py-8 text-center">
                <p className="font-mono text-xs text-zinc-400">No tasks in this view</p>
                <p className="mt-1 text-xs text-zinc-600">
                  Ask ZEN to create a task (e.g. &ldquo;Create a high priority task to ship v1 tomorrow&rdquo;).
                </p>
              </div>
            ) : (
              <ul className="divide-y divide-zinc-900">
                {filteredTasks.map((task) => {
                  const isDone = task.status === 'completed';
                  const isNew = highlightedIds.has(task.id);
                  return (
                    <li
                      key={task.id}
                      className={`group flex items-start gap-3 py-3 transition-colors ${
                        isNew ? 'bg-zinc-900 -mx-2 px-2' : ''
                      }`}
                    >
                      <button
                        type="button"
                        disabled={busyId === task.id}
                        onClick={() => void handleToggle(task.id, task.status)}
                        aria-label={isDone ? 'Mark task pending' : 'Mark task completed'}
                        className={`mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center border transition-colors ${
                          isDone
                            ? 'border-zinc-400 bg-zinc-800 text-white'
                            : 'border-zinc-700 hover:border-zinc-400'
                        }`}
                      >
                        {isDone && <Check className="h-3 w-3" />}
                      </button>

                      <div className="min-w-0 flex-1">
                        <p
                          className={`text-sm leading-snug break-words ${
                            isDone ? 'line-through text-zinc-600' : 'text-zinc-100'
                          }`}
                        >
                          {task.title}
                        </p>
                        <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 font-mono text-[10px] tabular-nums text-zinc-500 uppercase">
                          <span className={task.priority === 'high' ? 'text-zinc-200 font-semibold' : 'text-zinc-400'}>
                            {task.priority}
                          </span>
                          {task.due_date && (
                            <>
                              <span>·</span>
                              <span>due {task.due_date}</span>
                            </>
                          )}
                          <span>·</span>
                          <span>{task.id}</span>
                        </div>
                      </div>

                      <button
                        type="button"
                        disabled={busyId === task.id}
                        onClick={() => void handleDeleteTask(task.id)}
                        aria-label={`Delete task ${task.title}`}
                        className="p-1 text-zinc-600 transition-colors hover:text-zinc-200"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </li>
                  );
                })}
              </ul>
            )
          )}

          {activeTab === 'settings' && (
            <div className="space-y-6">
              {/* Live System Prompt Editor (Database-Persisted) */}
              <section aria-label="Live System Prompt Editor" className="space-y-2.5">
                <div className="flex items-center justify-between border-b border-zinc-800 pb-1.5 font-mono text-[10px] tracking-widest uppercase text-zinc-400">
                  <span>SYSTEM PROMPT (DB-PERSISTED)</span>
                  <span className="text-zinc-500">
                    {state?.isCustomSystemPrompt ? 'CUSTOM' : 'DEFAULT'}
                  </span>
                </div>

                <textarea
                  rows={5}
                  value={promptDraft}
                  onChange={(e) => setPromptDraft(e.target.value)}
                  placeholder="Enter custom system prompt for ZEN..."
                  className="w-full resize-y border border-zinc-800 bg-zinc-950 p-3 font-mono text-xs leading-relaxed text-zinc-200 placeholder:text-zinc-600 focus:border-zinc-400 focus:outline-none"
                />

                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 font-mono text-[10px] uppercase">
                    <button
                      type="button"
                      disabled={promptSaving}
                      onClick={() => void handleSavePrompt()}
                      className="inline-flex h-8 items-center gap-1.5 bg-zinc-100 px-3 font-semibold text-black transition-colors hover:bg-white disabled:opacity-40"
                    >
                      <Save className="h-3 w-3" />
                      <span>{promptSaving ? 'SAVING…' : 'SAVE PROMPT'}</span>
                    </button>

                    <button
                      type="button"
                      disabled={promptSaving}
                      onClick={() => void handleResetPrompt()}
                      className="inline-flex h-8 items-center gap-1.5 border border-zinc-800 bg-black px-3 text-zinc-400 transition-colors hover:border-zinc-500 hover:text-white disabled:opacity-40"
                    >
                      <RotateCcw className="h-3 w-3" />
                      <span>RESET DEFAULT</span>
                    </button>
                  </div>

                  {promptFeedback && (
                    <span className="font-mono text-[10px] tracking-wider text-zinc-300">
                      {promptFeedback}
                    </span>
                  )}
                </div>
              </section>

              {/* Frontend Controls (localStorage) */}
              <section aria-label="Frontend Controls" className="space-y-4">
                <div className="border-b border-zinc-800 pb-1.5 font-mono text-[10px] tracking-widest uppercase text-zinc-400">
                  VOICE &amp; HUD PREFERENCES (LOCAL)
                </div>

                {/* Voice Picker */}
                <div className="space-y-1.5">
                  <label
                    htmlFor="zen-voice-select"
                    className="block font-mono text-[10px] uppercase tracking-wider text-zinc-400"
                  >
                    SYNTHESIS VOICE
                  </label>
                  <select
                    id="zen-voice-select"
                    value={settings.voiceName}
                    onChange={(e) => onUpdateSettings({ voiceName: e.target.value })}
                    className="h-9 w-full border border-zinc-800 bg-zinc-950 px-2.5 font-mono text-xs text-zinc-200 focus:border-zinc-400 focus:outline-none"
                  >
                    <option value="">Auto (Default Male/Natural)</option>
                    {voices.map((v) => (
                      <option key={`${v.name}-${v.lang}`} value={v.name}>
                        {v.name} ({v.lang})
                      </option>
                    ))}
                  </select>
                </div>

                {/* Speech Rate */}
                <div className="space-y-1">
                  <div className="flex justify-between font-mono text-[10px] uppercase tracking-wider text-zinc-400">
                    <span>SPEECH RATE</span>
                    <span className="tabular-nums text-zinc-200">{settings.speechRate.toFixed(2)}x</span>
                  </div>
                  <input
                    type="range"
                    min="0.6"
                    max="1.6"
                    step="0.05"
                    value={settings.speechRate}
                    onChange={(e) => onUpdateSettings({ speechRate: parseFloat(e.target.value) })}
                    className="w-full accent-zinc-200"
                  />
                </div>

                {/* Speech Pitch */}
                <div className="space-y-1">
                  <div className="flex justify-between font-mono text-[10px] uppercase tracking-wider text-zinc-400">
                    <span>SPEECH PITCH</span>
                    <span className="tabular-nums text-zinc-200">{settings.speechPitch.toFixed(2)}</span>
                  </div>
                  <input
                    type="range"
                    min="0.6"
                    max="1.4"
                    step="0.05"
                    value={settings.speechPitch}
                    onChange={(e) => onUpdateSettings({ speechPitch: parseFloat(e.target.value) })}
                    className="w-full accent-zinc-200"
                  />
                </div>

                {/* Speech Silence Delay */}
                <div className="space-y-1">
                  <div className="flex justify-between font-mono text-[10px] uppercase tracking-wider text-zinc-400">
                    <span>SPEECH SILENCE DELAY</span>
                    <span className="tabular-nums text-zinc-200">
                      {((settings.silenceTimeoutMs ?? 1800) / 1000).toFixed(1)}s
                    </span>
                  </div>
                  <input
                    type="range"
                    min="600"
                    max="5000"
                    step="200"
                    value={settings.silenceTimeoutMs ?? 1800}
                    onChange={(e) =>
                      onUpdateSettings({ silenceTimeoutMs: parseInt(e.target.value, 10) })
                    }
                    className="w-full accent-zinc-200"
                  />
                </div>

                {/* Word-by-Word Display Speed */}
                <div className="space-y-1">
                  <div className="flex justify-between font-mono text-[10px] uppercase tracking-wider text-zinc-400">
                    <span>WORD REVEAL SPEED</span>
                    <span className="tabular-nums text-zinc-200">{settings.wordRevealSpeedMs}ms/word</span>
                  </div>
                  <input
                    type="range"
                    min="15"
                    max="150"
                    step="5"
                    value={settings.wordRevealSpeedMs}
                    onChange={(e) =>
                      onUpdateSettings({ wordRevealSpeedMs: parseInt(e.target.value, 10) })
                    }
                    className="w-full accent-zinc-200"
                  />
                </div>

                {/* Auto-Speak Toggle */}
                <div className="flex items-center justify-between border border-zinc-900 bg-zinc-950/60 px-3 py-2.5">
                  <span className="font-mono text-[10px] uppercase tracking-wider text-zinc-300">
                    AUTO-SPEAK REPLIES
                  </span>
                  <button
                    type="button"
                    onClick={() => onUpdateSettings({ autoSpeak: !settings.autoSpeak })}
                    className={`border px-3 py-1 font-mono text-[10px] uppercase transition-colors ${
                      settings.autoSpeak
                        ? 'border-zinc-300 bg-zinc-100 text-black font-semibold'
                        : 'border-zinc-700 bg-black text-zinc-400'
                    }`}
                  >
                    {settings.autoSpeak ? 'ON' : 'OFF'}
                  </button>
                </div>

                {/* Default View Mode */}
                <div className="flex items-center justify-between border border-zinc-900 bg-zinc-950/60 px-3 py-2.5">
                  <span className="font-mono text-[10px] uppercase tracking-wider text-zinc-300">
                    DEFAULT VIEW MODE
                  </span>
                  <div className="flex items-center gap-1 font-mono text-[10px] uppercase">
                    {(['hud', 'conversation'] as ViewMode[]).map((mode) => (
                      <button
                        key={mode}
                        type="button"
                        onClick={() => onUpdateSettings({ defaultViewMode: mode })}
                        className={`border px-2.5 py-1 transition-colors ${
                          settings.defaultViewMode === mode
                            ? 'border-zinc-300 bg-zinc-100 text-black font-semibold'
                            : 'border-zinc-800 bg-black text-zinc-400 hover:text-zinc-200'
                        }`}
                      >
                        {mode === 'hud' ? 'CLEAN HUD' : 'CONVERSATION'}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Optional Macrodroid Webhook & Reminder Lead */}
                <div className="grid grid-cols-1 gap-3 pt-1">
                  <div className="space-y-1">
                    <label
                      htmlFor="zen-macrodroid-url"
                      className="block font-mono text-[10px] uppercase tracking-wider text-zinc-400"
                    >
                      MACRODROID WEBHOOK URL
                    </label>
                    <input
                      id="zen-macrodroid-url"
                      type="url"
                      value={settings.macrodroidWebhookUrl ?? ''}
                      onChange={(e) => onUpdateSettings({ macrodroidWebhookUrl: e.target.value })}
                      placeholder="https://trigger.macrodroid.com/..."
                      className="h-8 w-full border border-zinc-800 bg-zinc-950 px-2.5 font-mono text-xs text-zinc-200 placeholder:text-zinc-700 focus:border-zinc-400 focus:outline-none"
                    />
                  </div>
                  <div className="space-y-1">
                    <div className="flex justify-between font-mono text-[10px] uppercase tracking-wider text-zinc-400">
                      <span>REMINDER LEAD TIME</span>
                      <span className="tabular-nums text-zinc-200">
                        {settings.reminderLeadSeconds ?? 15}s
                      </span>
                    </div>
                    <input
                      type="range"
                      min="0"
                      max="120"
                      step="5"
                      value={settings.reminderLeadSeconds ?? 15}
                      onChange={(e) =>
                        onUpdateSettings({ reminderLeadSeconds: parseInt(e.target.value, 10) })
                      }
                      className="w-full accent-zinc-200"
                    />
                  </div>

                  {/* Copyable Cron Pinger URL & Test MacroDroid Ring */}
                  <div className="space-y-1.5 pt-1">
                    <div className="flex items-center justify-between font-mono text-[10px] uppercase tracking-wider text-zinc-400">
                      <span>CRON PINGER URL</span>
                      <button
                        type="button"
                        onClick={() => {
                          void navigator.clipboard?.writeText(cronPingerUrl).then(() => {
                            setCronCopied(true);
                            window.setTimeout(() => setCronCopied(false), 2000);
                          });
                        }}
                        className="inline-flex items-center gap-1 text-zinc-300 hover:text-white"
                      >
                        <Copy className="h-3 w-3" />
                        <span>{cronCopied ? 'COPIED' : 'COPY'}</span>
                      </button>
                    </div>
                    <div className="truncate border border-zinc-900 bg-zinc-950 px-2.5 py-1.5 font-mono text-[10px] text-zinc-500">
                      {cronPingerUrl}
                    </div>
                  </div>

                  <div className="flex items-center justify-between gap-2 pt-1">
                    <button
                      type="button"
                      disabled={ringTesting || !settings.macrodroidWebhookUrl?.trim()}
                      onClick={async () => {
                        setRingTesting(true);
                        setRingStatus(null);
                        try {
                          await onTestMacrodroidRing(settings.macrodroidWebhookUrl);
                          setRingStatus('RING SENT');
                        } catch (err) {
                          setRingStatus(err instanceof Error ? err.message : 'RING FAILED');
                        } finally {
                          setRingTesting(false);
                          window.setTimeout(() => setRingStatus(null), 3500);
                        }
                      }}
                      className="inline-flex h-8 items-center gap-1.5 border border-zinc-700 bg-zinc-950 px-3 font-mono text-[10px] uppercase tracking-wider text-zinc-200 transition-colors hover:border-zinc-400 hover:text-white disabled:opacity-40"
                    >
                      <BellRing className="h-3 w-3" />
                      <span>{ringTesting ? 'RINGING…' : 'TEST MACRODROID RING'}</span>
                    </button>
                    {ringStatus && (
                      <span className="font-mono text-[10px] text-zinc-300 truncate">
                        {ringStatus}
                      </span>
                    )}
                  </div>
                </div>
              </section>

              {/* Compact Stored Memories Viewer/Editor (Supabase) */}
              <section aria-label="Stored Memories Editor" className="space-y-2.5">
                <div className="flex items-center justify-between border-b border-zinc-800 pb-1.5 font-mono text-[10px] tracking-widest uppercase text-zinc-400">
                  <span>STORED MEMORIES (SUPABASE)</span>
                  <button
                    type="button"
                    onClick={onRefresh}
                    className="text-zinc-500 hover:text-zinc-200 transition-colors"
                  >
                    SYNC ({savedMemories.length})
                  </button>
                </div>

                {savedMemories.length === 0 ? (
                  <p className="font-mono text-[11px] text-zinc-600">
                    No stored user memories in database yet.
                  </p>
                ) : (
                  <ul className="max-h-48 space-y-1.5 overflow-y-auto pr-1">
                    {savedMemories.map((mem) => (
                      <li
                        key={mem.id}
                        className="flex items-start justify-between gap-2 border border-zinc-900 bg-zinc-950/70 px-2.5 py-2"
                      >
                        <div className="min-w-0 flex-1">
                          <span className="font-mono text-[9px] uppercase text-zinc-500">
                            {mem.category}
                          </span>
                          <p className="text-xs text-zinc-300 break-words">
                            {mem.content || mem.fact}
                          </p>
                        </div>
                        <button
                          type="button"
                          disabled={busyId === mem.id}
                          onClick={() => void handleDeleteMemory(mem.id)}
                          aria-label="Delete stored memory"
                          className="p-1 text-zinc-600 transition-colors hover:text-zinc-200"
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="shrink-0 border-t border-zinc-900 px-4 py-2 font-mono text-[10px] text-zinc-600 flex items-center justify-between">
          <span>STORE: {state?.meta.storage ?? 'in-memory'}</span>
          <span className="tabular-nums">
            {state?.meta.syncedAt ? `SYNC ${formatShortDate(state.meta.syncedAt)}` : 'STANDBY'}
          </span>
        </div>
      </aside>
    </div>
  );
}
