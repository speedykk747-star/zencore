import { useCallback, useEffect, useRef, useState } from 'react';
import { Database, Mic, MicOff, Radio, Terminal, Volume2, VolumeX } from 'lucide-react';
import { AuthGate } from './components/AuthGate';
import { CommandConsole } from './components/CommandConsole';
import { DataDrawer } from './components/DataDrawer';
import { TopTelemetryBar } from './components/TopTelemetryBar';
import {
  authenticatePasscode,
  deleteMemoryApi,
  deleteTaskApi,
  fetchAuthStatus,
  fetchState,
  logoutSession,
  sendAgentMessage,
  setupInitialPasscode,
  toggleTaskStatusApi,
  triggerCronBriefing,
} from './services/apiClient';
import { ZenVoiceEngine } from './services/voiceEngine.ts';
import type {
  AuthStatusResponse,
  ChatMessage,
  StateSnapshot,
  TaskStatus,
} from './types/jarvis';

function createInitialGreeting(): ChatMessage {
  return {
    id: 'msg_boot_01',
    role: 'assistant',
    source: 'system',
    timestamp: new Date().toISOString(),
    content:
      'ZEN Core online, K. Enable Wake Mode to say "Zen" hands-free, or press Alt + Z anytime to speak directly.',
  };
}

export default function App() {
  const [authStatus, setAuthStatus] = useState<AuthStatusResponse | null>(null);
  const [isLoadingStatus, setIsLoadingStatus] = useState(true);

  // Kept strictly in React memory — never persisted to localStorage or sessionStorage
  const [sessionToken, setSessionToken] = useState<string | null>(null);
  const [sessionPasscode, setSessionPasscode] = useState<string | null>(null);

  const [messages, setMessages] = useState<ChatMessage[]>(() => [createInitialGreeting()]);
  const [isSending, setIsSending] = useState(false);
  const [isBriefingLoading, setIsBriefingLoading] = useState(false);

  const [stateSnapshot, setStateSnapshot] = useState<StateSnapshot | null>(null);
  const [isLoadingState, setIsLoadingState] = useState(false);
  const [stateError, setStateError] = useState<string | null>(null);
  const [highlightedIds, setHighlightedIds] = useState<Set<string>>(new Set());

  // Voice, Wake-Word & Hotkey states
  const [isVoiceMuted, setIsVoiceMuted] = useState(false);
  const [voiceState, setVoiceState] = useState({
    isListening: false,
    isWakeArmed: false,
    isAwakeCapturing: false,
    isSpeaking: false,
  });
  const [liveTranscript, setLiveTranscript] = useState('');

  const voiceEngineRef = useRef<ZenVoiceEngine | null>(null);
  const latestSendRef = useRef<(text: string) => Promise<void>>(async () => {});
  const isMutedRef = useRef(isVoiceMuted);
  isMutedRef.current = isVoiceMuted;

  // Mobile responsive switcher between Console and Data Drawer
  const [mobilePane, setMobilePane] = useState<'console' | 'inspector'>('console');

  const loadAuthStatus = useCallback(async () => {
    setIsLoadingStatus(true);
    try {
      const status = await fetchAuthStatus();
      setAuthStatus(status);
    } catch {
      setAuthStatus(null);
    } finally {
      setIsLoadingStatus(false);
    }
  }, []);

  useEffect(() => {
    void loadAuthStatus();
  }, [loadAuthStatus]);

  // Initialize ZEN Voice + Continuous Wake Engine once
  useEffect(() => {
    const engine = new ZenVoiceEngine({
      onTranscriptUpdate: (text) => setLiveTranscript(text),
      onFinalCommand: (cmd) => {
        void latestSendRef.current(cmd);
      },
      onStateChange: (next) => setVoiceState(next),
    });
    voiceEngineRef.current = engine;

    return () => {
      engine.armWakeMode(false);
      engine.stopSpeaking();
    };
  }, []);

  // Global Hotkey: Alt + Z (or Ctrl + Space) activates immediate listening
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!sessionToken) return;
      const isAltZ = e.altKey && e.key.toLowerCase() === 'z';
      const isCtrlSpace = e.ctrlKey && e.code === 'Space';
      if (isAltZ || isCtrlSpace) {
        e.preventDefault();
        voiceEngineRef.current?.triggerImmediateListen();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [sessionToken]);

  const highlightNewRecords = useCallback((ids: string[]) => {
    if (ids.length === 0) return;
    setHighlightedIds(new Set(ids));
    window.setTimeout(() => {
      setHighlightedIds(new Set());
    }, 4500);
  }, []);

  const refreshState = useCallback(
    async (tokenOverride?: string, newlyCreatedIds?: string[]) => {
      const activeToken = tokenOverride ?? sessionToken;
      if (!activeToken) return;
      setIsLoadingState(true);
      setStateError(null);
      try {
        const snapshot = await fetchState(activeToken);
        setStateSnapshot(snapshot);
        if (newlyCreatedIds && newlyCreatedIds.length > 0) {
          highlightNewRecords(newlyCreatedIds);
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Unable to sync /api/state.';
        setStateError(msg);
        if (msg.toLowerCase().includes('unauthorized')) {
          setSessionToken(null);
          setSessionPasscode(null);
        }
      } finally {
        setIsLoadingState(false);
      }
    },
    [sessionToken, highlightNewRecords],
  );

  async function handleUnlock(passcode: string) {
    const auth = await authenticatePasscode(passcode);
    setSessionToken(auth.token);
    setSessionPasscode(passcode);
    const greeting = createInitialGreeting();
    setMessages([greeting]);
    voiceEngineRef.current?.speak('ZEN Core online, K.', isMutedRef.current);
    await refreshState(auth.token);
  }

  async function handleSetupPasscode(passcode: string) {
    const auth = await setupInitialPasscode(passcode);
    setSessionToken(auth.token);
    setSessionPasscode(passcode);
    setMessages([createInitialGreeting()]);
    await loadAuthStatus();
    await refreshState(auth.token);
  }

  async function handleLock() {
    voiceEngineRef.current?.armWakeMode(false);
    voiceEngineRef.current?.stopSpeaking();
    if (sessionToken) {
      await logoutSession(sessionToken);
    }
    setSessionToken(null);
    setSessionPasscode(null);
    setStateSnapshot(null);
    setStateError(null);
    setMessages([createInitialGreeting()]);
    await loadAuthStatus();
  }

  const handleSendMessage = useCallback(
    async (text: string) => {
      if (!sessionToken || !text.trim()) return;

      const userMsg: ChatMessage = {
        id: `msg_u_${Date.now()}`,
        role: 'user',
        content: text,
        timestamp: new Date().toISOString(),
      };

      const historyPayload = messages
        .filter((m) => m.source !== 'system')
        .slice(-8)
        .map((m) => ({ role: m.role, content: m.content }));

      setMessages((prev) => [...prev, userMsg]);
      setIsSending(true);

      try {
        const response = (await sendAgentMessage(
          sessionToken,
          text,
          historyPayload,
        )) as Awaited<ReturnType<typeof sendAgentMessage>> & { state?: StateSnapshot | null };

        const assistantMsg: ChatMessage = {
          id: `msg_a_${Date.now()}`,
          role: 'assistant',
          source: 'agent',
          content: response.reply,
          timestamp: response.timestamp,
          tool_logs: response.tool_logs,
        };
        setMessages((prev) => [...prev, assistantMsg]);

        // Speak ZEN's reply aloud immediately
        voiceEngineRef.current?.speak(response.reply, isMutedRef.current);

        // Extract newly created IDs
        const createdIds: string[] = [];
        for (const log of response.tool_logs) {
          if (log.status !== 'ok') continue;
          const taskObj = log.result?.task as { id?: string } | undefined;
          const memObj = log.result?.memory as { id?: string } | undefined;
          if (taskObj?.id) createdIds.push(taskObj.id);
          if (memObj?.id) createdIds.push(memObj.id);
        }

        // Apply inline state snapshot immediately if returned, otherwise refresh
        if (response.state) {
          setStateSnapshot(response.state);
          highlightNewRecords(createdIds);
        } else if (response.tool_logs.length > 0) {
          await refreshState(sessionToken, createdIds);
        }
      } catch (err) {
        const errorText = `Request error: ${
          err instanceof Error ? err.message : 'Unable to reach /api/agent.'
        }`;
        const errorMsg: ChatMessage = {
          id: `msg_err_${Date.now()}`,
          role: 'assistant',
          source: 'system',
          timestamp: new Date().toISOString(),
          content: errorText,
        };
        setMessages((prev) => [...prev, errorMsg]);
      } finally {
        setIsSending(false);
      }
    },
    [sessionToken, messages, refreshState, highlightNewRecords],
  );

  latestSendRef.current = handleSendMessage;

  async function handleTriggerBriefing() {
    if (!sessionPasscode || isBriefingLoading) return;
    setIsBriefingLoading(true);
    setMobilePane('console');

    try {
      const data = await triggerCronBriefing(sessionPasscode);
      const briefingMessage: ChatMessage = {
        id: `msg_cron_${Date.now()}`,
        role: 'assistant',
        source: 'cron-briefing',
        timestamp: data.briefing.generatedAt,
        content: data.briefing.briefingText,
        tool_logs: [data.tool_log],
      };
      setMessages((prev) => [...prev, briefingMessage]);
      voiceEngineRef.current?.speak(data.briefing.briefingText, isMutedRef.current);
      await refreshState();
    } catch (err) {
      const errMessage: ChatMessage = {
        id: `msg_cron_err_${Date.now()}`,
        role: 'assistant',
        source: 'system',
        timestamp: new Date().toISOString(),
        content: `Briefing trigger failed: ${
          err instanceof Error ? err.message : 'Unauthorized cron request.'
        }`,
      };
      setMessages((prev) => [...prev, errMessage]);
    } finally {
      setIsBriefingLoading(false);
    }
  }

  async function handleToggleTask(taskId: string, nextStatus: TaskStatus) {
    if (!sessionToken) return;
    await toggleTaskStatusApi(sessionToken, taskId, nextStatus);
    await refreshState();
  }

  async function handleDeleteTask(taskId: string) {
    if (!sessionToken) return;
    await deleteTaskApi(sessionToken, taskId);
    await refreshState();
  }

  async function handleDeleteMemory(memoryId: string) {
    if (!sessionToken) return;
    await deleteMemoryApi(sessionToken, memoryId);
    await refreshState();
  }

  function handleToggleWakeMode() {
    const next = !voiceState.isWakeArmed;
    voiceEngineRef.current?.armWakeMode(next);
  }

  function handleToggleMute() {
    const nextMuted = !isVoiceMuted;
    setIsVoiceMuted(nextMuted);
    if (nextMuted) {
      voiceEngineRef.current?.stopSpeaking();
    }
  }

  const isUnlocked = Boolean(sessionToken);
  const brainLabel = authStatus?.telemetry.brain ?? 'STUBBED';
  const storageLabel = authStatus?.telemetry.storage ?? 'IN-MEMORY';

  return (
    <div className="flex h-dvh flex-col overflow-hidden bg-[#090D16] text-slate-100">
      <TopTelemetryBar
        brainLabel={brainLabel}
        storageLabel={storageLabel}
        isUnlocked={isUnlocked}
        isBriefingLoading={isBriefingLoading}
        onTriggerBriefing={() => void handleTriggerBriefing()}
        onLock={() => void handleLock()}
      />

      {!isUnlocked ? (
        <AuthGate
          authStatus={authStatus}
          isLoadingStatus={isLoadingStatus}
          onUnlock={handleUnlock}
          onSetupPasscode={handleSetupPasscode}
        />
      ) : (
        <>
          {/* Hands-Free Voice & Wake Control Bar */}
          <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-slate-800/80 bg-[#0B111E] px-4 py-2 text-xs">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleToggleWakeMode}
                className={`flex items-center gap-1.5 rounded-md border px-2.5 py-1 font-medium transition-colors ${
                  voiceState.isAwakeCapturing
                    ? 'border-emerald-400/60 bg-emerald-500/20 text-emerald-200 animate-pulse'
                    : voiceState.isWakeArmed
                      ? 'border-cyan-500/40 bg-cyan-500/15 text-cyan-200'
                      : 'border-slate-700 bg-slate-900/80 text-slate-400 hover:text-slate-200'
                }`}
              >
                {voiceState.isWakeArmed ? (
                  <Radio className="h-3.5 w-3.5 text-cyan-400" />
                ) : (
                  <MicOff className="h-3.5 w-3.5" />
                )}
                <span>
                  {voiceState.isAwakeCapturing
                    ? 'Listening (pause 1.8s to send)...'
                    : voiceState.isWakeArmed
                      ? 'Wake Armed: Say "Zen"'
                      : 'Wake Mode: OFF'}
                </span>
              </button>

              <button
                type="button"
                onClick={() => voiceEngineRef.current?.triggerImmediateListen()}
                title="Shortcut: Alt + Z"
                className="flex items-center gap-1.5 rounded-md border border-slate-700 bg-slate-900/80 px-2.5 py-1 text-slate-300 hover:border-cyan-500/40 hover:text-cyan-200"
              >
                <Mic className="h-3.5 w-3.5 text-cyan-400" />
                <span>Speak (Alt+Z)</span>
              </button>

              <button
                type="button"
                onClick={handleToggleMute}
                className={`flex items-center gap-1.5 rounded-md border px-2.5 py-1 transition-colors ${
                  isVoiceMuted
                    ? 'border-rose-500/30 bg-rose-500/10 text-rose-300'
                    : 'border-slate-700 bg-slate-900/80 text-slate-300 hover:text-white'
                }`}
              >
                {isVoiceMuted ? (
                  <VolumeX className="h-3.5 w-3.5" />
                ) : (
                  <Volume2 className="h-3.5 w-3.5 text-emerald-400" />
                )}
                <span>{isVoiceMuted ? 'Muted' : voiceState.isSpeaking ? 'Speaking...' : 'Voice On'}</span>
              </button>
            </div>

            {liveTranscript && (
              <div className="truncate font-mono text-[11px] text-emerald-300">
                &gt; {liveTranscript}
              </div>
            )}
          </div>

          {/* Mobile Pane Switcher */}
          <div className="flex lg:hidden shrink-0 border-b border-slate-800/80 bg-[#0B111E] px-4 py-2 gap-2">
            <button
              type="button"
              onClick={() => setMobilePane('console')}
              className={`flex flex-1 items-center justify-center gap-1.5 rounded-md py-1.5 text-xs font-medium transition-colors ${
                mobilePane === 'console'
                  ? 'bg-cyan-500/15 text-cyan-200 border border-cyan-500/35'
                  : 'text-slate-400 border border-slate-800'
              }`}
            >
              <Terminal className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Console</span>
            </button>
            <button
              type="button"
              onClick={() => setMobilePane('inspector')}
              className={`flex flex-1 items-center justify-center gap-1.5 rounded-md py-1.5 text-xs font-medium transition-colors ${
                mobilePane === 'inspector'
                  ? 'bg-emerald-500/15 text-emerald-200 border border-emerald-500/35'
                  : 'text-slate-400 border border-slate-800'
              }`}
            >
              <Database className="h-3.5 w-3.5" aria-hidden="true" />
              <span>
                State ({stateSnapshot?.stats.pendingTasks ?? 0}/{stateSnapshot?.stats.totalMemories ?? 0})
              </span>
            </button>
          </div>

          {/* Responsive Main HUD Grid */}
          <div className="mx-auto flex min-h-0 w-full max-w-[1600px] flex-1 flex-col lg:flex-row overflow-hidden">
            <div
              className={`min-h-0 flex-1 flex-col ${
                mobilePane === 'console' ? 'flex' : 'hidden lg:flex'
              }`}
            >
              <CommandConsole
                messages={messages}
                isSending={isSending}
                onSendMessage={handleSendMessage}
              />
            </div>

            <div
              className={`min-h-0 flex-1 lg:flex-none flex-col ${
                mobilePane === 'inspector' ? 'flex' : 'hidden lg:flex'
              }`}
            >
              <DataDrawer
                state={stateSnapshot}
                isLoading={isLoadingState}
                error={stateError}
                highlightedIds={highlightedIds}
                onRefresh={() => void refreshState()}
                onToggleTask={handleToggleTask}
                onDeleteTask={handleDeleteTask}
                onDeleteMemory={handleDeleteMemory}
              />
            </div>
          </div>
        </>
      )}
    </div>
  );
}
