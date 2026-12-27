import { useEffect, useMemo, useState } from 'react';
import { Activity, BellRing, Check, Copy, Lock, RefreshCw, RotateCcw, Save, Search, Trash2, Volume2, Mic, X } from 'lucide-react';
import {
  clearTelemetry,
  getTelemetrySnapshot,
  recordTelemetryEvent,
  setActiveSttEngine,
  subscribeTelemetry,
  type TelemetrySnapshot,
} from '../services/telemetryStore';
import { speakWithZenVoice } from '../services/voiceEngine';
import type {
  FrontendSettings,
  MemoryCategory,
  StateSnapshot,
  SttEngineMode,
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

  const [telemetry, setTelemetry] = useState<TelemetrySnapshot>(() => getTelemetrySnapshot());
  const [sttTesting, setSttTesting] = useState(false);
  const [ttsTesting, setTtsTesting] = useState(false);
  const [showFallbacks, setShowFallbacks] = useState(false);

  useEffect(() => {
    if (typeof state?.systemPrompt === 'string') {
      setPromptDraft(state.systemPrompt);
    }
  }, [state?.systemPrompt]);

  useEffect(() => {
    return subscribeTelemetry((snap) => setTelemetry(snap));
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

              {/* A. Active Services & Engine Controls */}
              <section aria-label="Active Services and Engine Controls" className="space-y-3">
                <div className="flex items-center justify-between border-b border-zinc-800 pb-1.5 font-mono text-[10px] tracking-widest uppercase text-zinc-400">
                  <span>ACTIVE SERVICES &amp; ENGINE CONTROLS</span>
                  <button
                    type="button"
                    onClick={() => setShowFallbacks((prev) => !prev)}
                    className="text-zinc-500 hover:text-zinc-200"
                  >
                    {showFallbacks ? 'HIDE FALLBACKS' : 'SHOW FALLBACKS'}
                  </button>
                </div>

                <div className="space-y-2 font-mono text-[11px]">
                  {/* STT Service */}
                  <div className="border border-zinc-800 bg-zinc-950 p-2.5 space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-[10px] uppercase tracking-wider text-zinc-500">
                        SPEECH-TO-TEXT (STT)
                      </span>
                      <span className="text-[10px] text-zinc-300">
                        {(settings.sttMode ?? 'browser').toUpperCase()}
                      </span>
                    </div>
                    <select
                      aria-label="STT Engine"
                      value={settings.sttMode ?? 'browser'}
                      onChange={(e) => {
                        const nextMode = e.target.value as SttEngineMode;
                        onUpdateSettings({ sttMode: nextMode });
                        setActiveSttEngine(nextMode);
                      }}
                      className="h-8 w-full border border-zinc-800 bg-black px-2 font-mono text-xs text-zinc-100 focus:border-zinc-400 focus:outline-none"
                    >
                      <option value="browser">
                        Browser SpeechRecognition (Instant · Default)
                      </option>
                      <option value="moonshine">
                        Moonshine-base ONNX (Local Web Worker)
                      </option>
                      <option value="gemini">
                        Gemini Transcribe 1 (/api/zen/stt · Smart Mode)
                      </option>
                    </select>
                    {showFallbacks && (
                      <div className="border-t border-zinc-900 pt-1.5 text-[10px] text-zinc-500">
                        Active: {telemetry.services.stt.engine} ({telemetry.services.stt.endpoint})
                      </div>
                    )}
                  </div>

                  {/* TTS Service */}
                  <div className="border border-zinc-800 bg-zinc-950 p-2.5 space-y-1.5">
                    <div className="flex items-center justify-between">
                      <span className="text-[10px] uppercase tracking-wider text-zinc-500">
                        TEXT-TO-SPEECH (TTS)
                      </span>
                      <span className="text-[10px] text-zinc-300">PRIMARY · WASM</span>
                    </div>
                    <div className="text-xs text-zinc-100">
                      Piper (WASM) ·{' '}
                      <span className="text-zinc-300">en_GB-northern_english_male-medium</span>
                    </div>
                    <div className="flex items-center justify-between text-[10px] text-zinc-500 tabular-nums">
                      <span>
                        Cold Load: {typeof telemetry.piperColdLoadMs === 'number' ? `${telemetry.piperColdLoadMs}ms` : 'OPFS Cached / Pending'}
                      </span>
                      <span>
                        Inference: {telemetry.services.tts.lastLatencyMs !== null ? `${telemetry.services.tts.lastLatencyMs}ms` : '—'}
                      </span>
                    </div>
                    {showFallbacks && (
                      <div className="border-t border-zinc-900 pt-1.5 text-[10px] text-zinc-500">
                        Fallbacks (on error only): msedge-tts (/api/zen/tts) → Browser speechSynthesis
                      </div>
                    )}
                  </div>

                  {/* AI Brain / Memory */}
                  <div className="border border-zinc-800 bg-zinc-950 p-2.5 space-y-1">
                    <div className="flex items-center justify-between">
                      <span className="text-[10px] uppercase tracking-wider text-zinc-500">
                        AI BRAIN / MEMORY
                      </span>
                      <span className="text-[10px] text-zinc-300">ACTIVE</span>
                    </div>
                    <div className="text-xs text-zinc-200">
                      Route: /api/agent · DB: Supabase · zen_memory / zen_tasks
                    </div>
                  </div>
                </div>
              </section>

              {/* B. Live Diagnostics & Statistics Board */}
              {(() => {
                const serviceList = Object.values(telemetry.services);
                const hasError = serviceList.some((s) => s.status === 'Error');
                const hasFallback = serviceList.some((s) => s.status === 'Fallback');
                const summaryLabel = hasError
                  ? 'Error'
                  : hasFallback
                    ? 'Fallback Active'
                    : 'All Primary OK';

                return (
                  <section aria-label="Live Diagnostics and Statistics Board" className="space-y-3">
                    <div className="flex items-center justify-between border-b border-zinc-800 pb-1.5 font-mono text-[10px] tracking-widest uppercase">
                      <span className="flex items-center gap-1.5 text-zinc-400">
                        <Activity className="h-3 w-3 text-red-500" />
                        LIVE DIAGNOSTICS &amp; STATS
                      </span>
                      <span
                        className={`px-1.5 py-0.5 border text-[9px] ${
                          hasError || hasFallback
                            ? 'border-red-500/60 bg-red-950/30 text-red-300'
                            : 'border-zinc-700 bg-zinc-950 text-zinc-200'
                        }`}
                      >
                        {summaryLabel}
                      </span>
                    </div>

                    {/* Quick Controls */}
                    <div className="flex flex-wrap items-center gap-2 font-mono text-[10px] uppercase">
                      <button
                        type="button"
                        disabled={sttTesting}
                        onClick={async () => {
                          setSttTesting(true);
                          const startedAt = performance.now();
                          try {
                            // Minimal 0.25s 8kHz mono PCM WAV header + silence for route verification
                            const wavBytes = new Uint8Array(44 + 2000);
                            const view = new DataView(wavBytes.buffer);
                            const writeStr = (off: number, str: string) => {
                              for (let i = 0; i < str.length; i++) view.setUint8(off + i, str.charCodeAt(i));
                            };
                            writeStr(0, 'RIFF');
                            view.setUint32(4, 36 + 2000, true);
                            writeStr(8, 'WAVE');
                            writeStr(12, 'fmt ');
                            view.setUint32(16, 16, true);
                            view.setUint16(20, 1, true);
                            view.setUint16(22, 1, true);
                            view.setUint32(24, 8000, true);
                            view.setUint32(28, 16000, true);
                            view.setUint16(32, 2, true);
                            view.setUint16(34, 16, true);
                            writeStr(36, 'data');
                            view.setUint32(40, 2000, true);

                            const res = await fetch('/api/zen/stt', {
                              method: 'POST',
                              headers: { 'Content-Type': 'audio/wav' },
                              body: wavBytes,
                            });
                            const data = await res.json().catch(() => ({}));
                            if (!res.ok) {
                              throw new Error(typeof data?.error === 'string' ? data.error : `HTTP ${res.status}`);
                            }
                            recordTelemetryEvent({
                              service: 'stt',
                              endpoint: '/api/zen/stt',
                              engine: data.engine || 'gemini-transcribe-1',
                              httpStatus: res.status,
                              status: 'OK 200',
                              latencyMs: data.latencyMs || performance.now() - startedAt,
                            });
                          } catch (err) {
                            recordTelemetryEvent({
                              service: 'stt',
                              endpoint: '/api/zen/stt',
                              engine: 'gemini-transcribe-1',
                              httpStatus: 'ERR',
                              status: 'Error',
                              latencyMs: performance.now() - startedAt,
                              error: err instanceof Error ? err.message : 'STT test failed',
                            });
                          } finally {
                            setSttTesting(false);
                          }
                        }}
                        className="inline-flex h-7 items-center gap-1.5 border border-zinc-700 bg-zinc-950 px-2.5 text-zinc-200 hover:border-red-500/70 hover:text-white disabled:opacity-40"
                      >
                        <Mic className="h-3 w-3 text-red-400" />
                        <span>{sttTesting ? 'TESTING STT…' : 'TEST STT ROUTE'}</span>
                      </button>

                      <button
                        type="button"
                        disabled={ttsTesting}
                        onClick={() => {
                          setTtsTesting(true);
                          speakWithZenVoice('Piper neural voice synthesis verified.', {
                            onEnd: () => setTtsTesting(false),
                          });
                        }}
                        className="inline-flex h-7 items-center gap-1.5 border border-zinc-700 bg-zinc-950 px-2.5 text-zinc-200 hover:border-red-500/70 hover:text-white disabled:opacity-40"
                      >
                        <Volume2 className="h-3 w-3 text-red-400" />
                        <span>{ttsTesting ? 'SPEAKING…' : 'TEST TTS'}</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => clearTelemetry()}
                        className="inline-flex h-7 items-center gap-1 border border-zinc-800 bg-black px-2.5 text-zinc-400 hover:border-zinc-500 hover:text-white"
                      >
                        <span>CLEAR STATS</span>
                      </button>
                    </div>

                    {/* Live Service Table */}
                    <div className="overflow-x-auto border border-zinc-800 bg-zinc-950">
                      <table className="w-full text-left font-mono text-[10px] tabular-nums">
                        <thead className="border-b border-zinc-800 text-zinc-500 uppercase">
                          <tr>
                            <th className="px-2 py-1.5">Service</th>
                            <th className="px-2 py-1.5">Engine</th>
                            <th className="px-2 py-1.5">Endpoint</th>
                            <th className="px-2 py-1.5">Status</th>
                            <th className="px-2 py-1.5 text-right">Lat</th>
                            <th className="px-2 py-1.5 text-right">Req/Fb</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-zinc-900 text-zinc-300">
                          {serviceList.map((svc) => (
                            <tr key={svc.key}>
                              <td className="px-2 py-1.5 font-medium text-zinc-100 whitespace-nowrap">
                                {svc.label}
                              </td>
                              <td className="px-2 py-1.5 max-w-[110px] truncate text-zinc-400" title={svc.engine}>
                                {svc.engine}
                              </td>
                              <td className="px-2 py-1.5 text-zinc-500 whitespace-nowrap">
                                {svc.endpoint}
                              </td>
                              <td className="px-2 py-1.5 whitespace-nowrap">
                                <span
                                  className={
                                    svc.status === 'Error' || svc.status === 'Fallback'
                                      ? 'text-red-400'
                                      : svc.status === 'OK 200'
                                        ? 'text-zinc-100'
                                        : 'text-zinc-500'
                                  }
                                >
                                  {svc.status}
                                </span>
                              </td>
                              <td className="px-2 py-1.5 text-right whitespace-nowrap text-zinc-400">
                                {svc.lastLatencyMs !== null ? `${svc.lastLatencyMs}ms` : '—'}
                              </td>
                              <td className="px-2 py-1.5 text-right whitespace-nowrap text-zinc-400">
                                {svc.requests}/{svc.fallbacks}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>

                    {/* Recent Request Log (last 10-15 events) */}
                    <div className="space-y-1">
                      <div className="font-mono text-[10px] uppercase tracking-wider text-zinc-500">
                        RECENT REQUEST LOG ({telemetry.logs.length}/15)
                      </div>
                      {telemetry.logs.length === 0 ? (
                        <div className="border border-dashed border-zinc-800 px-3 py-3 font-mono text-[10px] text-zinc-600">
                          No requests logged yet.
                        </div>
                      ) : (
                        <ul className="max-h-40 space-y-1 overflow-y-auto border border-zinc-900 bg-black p-2 font-mono text-[10px]">
                          {telemetry.logs.map((log) => (
                            <li
                              key={log.id}
                              className="border-b border-zinc-900/80 pb-1 last:border-b-0 last:pb-0"
                            >
                              <div className="flex items-center justify-between gap-2 tabular-nums">
                                <span className="truncate text-zinc-300">
                                  {formatShortDate(log.timestamp)} · {log.endpoint} · {log.engine}
                                </span>
                                <span
                                  className={`shrink-0 ${
                                    log.status === 'Error' || log.status === 'Fallback'
                                      ? 'text-red-400'
                                      : 'text-zinc-400'
                                  }`}
                                >
                                  {log.httpStatus} ({log.latencyMs}ms)
                                </span>
                              </div>
                              {log.error && (
                                <div className="mt-0.5 truncate text-[9px] text-red-400/90">
                                  {log.error}
                                </div>
                              )}
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  </section>
                );
              })()}

              {/* HUD & Timing Controls (localStorage + Cookies + Supabase) */}
              <section aria-label="HUD Controls" className="space-y-4">
                <div className="border-b border-zinc-800 pb-1.5 font-mono text-[10px] tracking-widest uppercase text-zinc-400">
                  HUD &amp; TIMING PREFERENCES
                </div>

                {/* Editable Send Trigger Word */}
                <div className="space-y-1.5">
                  <label
                    htmlFor="zen-trigger-word"
                    className="block font-mono text-[10px] uppercase tracking-wider text-zinc-400"
                  >
                    SEND TRIGGER WORD
                  </label>
                  <input
                    id="zen-trigger-word"
                    type="text"
                    value={settings.triggerWord ?? 'zengo'}
                    onChange={(e) => onUpdateSettings({ triggerWord: e.target.value })}
                    placeholder="zengo"
                    className="h-8 w-full border border-zinc-800 bg-zinc-950 px-2.5 font-mono text-xs text-zinc-200 placeholder:text-zinc-600 focus:border-zinc-400 focus:outline-none"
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
