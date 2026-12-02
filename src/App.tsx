import { useCallback, useEffect, useState } from 'react';
import { Database, Terminal } from 'lucide-react';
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
      'JARVIS Core unlocked. Brain adapter is running in stubbed function-calling mode against in-memory storage.\n\nIssue a command below, use voice input, or press Trigger Briefing in the top bar to test /api/cron/briefing.',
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
          setHighlightedIds(new Set(newlyCreatedIds));
          window.setTimeout(() => {
            setHighlightedIds(new Set());
          }, 4500);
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
    [sessionToken],
  );

  async function handleUnlock(passcode: string) {
    const auth = await authenticatePasscode(passcode);
    setSessionToken(auth.token);
    setSessionPasscode(passcode);
    setMessages([createInitialGreeting()]);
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

  async function handleSendMessage(text: string) {
    if (!sessionToken) return;

    const userMsg: ChatMessage = {
      id: `msg_u_${Date.now()}`,
      role: 'user',
      content: text,
      timestamp: new Date().toISOString(),
    };

    const historyPayload = messages
      .filter((m) => m.source !== 'system')
      .slice(-12)
      .map((m) => ({ role: m.role, content: m.content }));

    setMessages((prev) => [...prev, userMsg]);
    setIsSending(true);

    try {
      const response = await sendAgentMessage(sessionToken, text, historyPayload);
      const assistantMsg: ChatMessage = {
        id: `msg_a_${Date.now()}`,
        role: 'assistant',
        source: 'agent',
        content: response.reply,
        timestamp: response.timestamp,
        tool_logs: response.tool_logs,
      };
      setMessages((prev) => [...prev, assistantMsg]);

      // Extract any newly created task/memory IDs so the inspector highlights them immediately
      const createdIds: string[] = [];
      for (const log of response.tool_logs) {
        if (log.status !== 'ok') continue;
        const taskObj = log.result?.task as { id?: string } | undefined;
        const memObj = log.result?.memory as { id?: string } | undefined;
        if (taskObj?.id) createdIds.push(taskObj.id);
        if (memObj?.id) createdIds.push(memObj.id);
      }

      if (response.tool_logs.length > 0) {
        await refreshState(sessionToken, createdIds);
      }
    } catch (err) {
      const errorMsg: ChatMessage = {
        id: `msg_err_${Date.now()}`,
        role: 'assistant',
        source: 'system',
        timestamp: new Date().toISOString(),
        content: `Request error: ${err instanceof Error ? err.message : 'Unable to reach /api/agent.'}`,
      };
      setMessages((prev) => [...prev, errorMsg]);
    } finally {
      setIsSending(false);
    }
  }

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
                State ({(stateSnapshot?.stats.pendingTasks ?? 0)}/{(stateSnapshot?.stats.totalMemories ?? 0)})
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
