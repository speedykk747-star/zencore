import { useCallback, useEffect, useRef, useState } from 'react';
import { createClient } from '@supabase/supabase-js';
import { AuthGate } from './components/AuthGate';
import { CommandConsole } from './components/CommandConsole';
import { DataDrawer } from './components/DataDrawer';
import { GuestCallView } from './components/GuestCallView';
import { IncomingCallOverlay } from './components/IncomingCallOverlay';
import { TopTelemetryBar } from './components/TopTelemetryBar';
import {
  authenticatePasscode,
  deleteMemoryApi,
  deleteTaskApi,
  fetchAuthStatus,
  fetchLatestCallRoom,
  fetchState,
  logoutSession,
  resetSystemPromptApi,
  saveSettingsApi,
  saveSystemPromptApi,
  sendAgentMessage,
  setupInitialPasscode,
  testMacrodroidRingApi,
  toggleTaskStatusApi,
  triggerHudBriefing,
} from './services/apiClient';
import { ZenVoiceEngine, hydratePiperTts, resolveConsistentMaleVoice } from './services/voiceEngine';
import type {
  AuthStatusResponse,
  CallRoomSnapshot,
  ChatMessage,
  FrontendSettings,
  HudCommand,
  StateSnapshot,
  TaskStatus,
  ViewMode,
} from './types/zen';

const SESSION_TOKEN_KEY = 'zen_session_token';
const SETTINGS_STORAGE_KEY = 'zen_frontend_settings';
const PREFS_COOKIE_NAME = 'zen_prefs';

function isLongExplanation(text: string): boolean {
  const clean = text.trim();
  if (clean.length > 380) return true;
  if (clean.includes('```')) return true;
  if (/\n\s*\n/.test(clean)) return true;
  if (clean.split('\n').length >= 4) return true;
  return false;
}

const DEFAULT_SETTINGS: FrontendSettings = {
  voiceName: '',
  speechRate: 1.04,
  speechPitch: 0.95,
  autoSpeak: true,
  wordRevealSpeedMs: 45,
  defaultViewMode: 'hud',
  silenceTimeoutMs: 1800,
  sttMode: 'browser',
  triggerWord: 'zengo',
  macrodroidWebhookUrl: '',
  reminderLeadSeconds: 15,
};

function readPrefsCookie(): Partial<FrontendSettings> | null {
  try {
    const match = document.cookie
      .split('; ')
      .find((row) => row.startsWith(`${PREFS_COOKIE_NAME}=`));
    if (!match) return null;
    return JSON.parse(decodeURIComponent(match.split('=').slice(1).join('=')));
  } catch {
    return null;
  }
}

function persistClientSettings(next: FrontendSettings) {
  try {
    window.localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage quota errors
  }
  try {
    const encoded = encodeURIComponent(JSON.stringify(next));
    document.cookie = `${PREFS_COOKIE_NAME}=${encoded}; Path=/; Max-Age=31536000; SameSite=Lax`;
  } catch {
    // Ignore cookie errors
  }
}

function normalizeSettings(raw: Partial<FrontendSettings> | null | undefined): FrontendSettings {
  if (!raw || typeof raw !== 'object') return DEFAULT_SETTINGS;
  return {
    voiceName: typeof raw.voiceName === 'string' ? raw.voiceName : DEFAULT_SETTINGS.voiceName,
    speechRate: typeof raw.speechRate === 'number' ? raw.speechRate : DEFAULT_SETTINGS.speechRate,
    speechPitch: typeof raw.speechPitch === 'number' ? raw.speechPitch : DEFAULT_SETTINGS.speechPitch,
    autoSpeak: typeof raw.autoSpeak === 'boolean' ? raw.autoSpeak : DEFAULT_SETTINGS.autoSpeak,
    wordRevealSpeedMs:
      typeof raw.wordRevealSpeedMs === 'number'
        ? raw.wordRevealSpeedMs
        : DEFAULT_SETTINGS.wordRevealSpeedMs,
    defaultViewMode: raw.defaultViewMode === 'conversation' ? 'conversation' : 'hud',
    silenceTimeoutMs:
      typeof raw.silenceTimeoutMs === 'number'
        ? Math.min(5000, Math.max(600, raw.silenceTimeoutMs))
        : DEFAULT_SETTINGS.silenceTimeoutMs,
    sttMode:
      raw.sttMode === 'gemini' || raw.sttMode === 'moonshine' ? raw.sttMode : 'browser',
    triggerWord:
      typeof raw.triggerWord === 'string' && raw.triggerWord.trim()
        ? raw.triggerWord.trim()
        : DEFAULT_SETTINGS.triggerWord,
    macrodroidWebhookUrl:
      typeof raw.macrodroidWebhookUrl === 'string'
        ? raw.macrodroidWebhookUrl
        : DEFAULT_SETTINGS.macrodroidWebhookUrl,
    reminderLeadSeconds:
      typeof raw.reminderLeadSeconds === 'number'
        ? raw.reminderLeadSeconds
        : DEFAULT_SETTINGS.reminderLeadSeconds,
  };
}

function loadStoredSettings(): FrontendSettings {
  try {
    const cookiePrefs = readPrefsCookie();
    if (cookiePrefs) return normalizeSettings(cookiePrefs);
    const raw = window.localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (!raw) return DEFAULT_SETTINGS;
    return normalizeSettings(JSON.parse(raw));
  } catch {
    return DEFAULT_SETTINGS;
  }
}

export default function App() {
  const guestCallMatch =
    typeof window !== 'undefined'
      ? window.location.pathname.match(/^\/call\/([a-zA-Z0-9_-]+)\/?$/)
      : null;

  if (guestCallMatch) {
    return <GuestCallView roomId={guestCallMatch[1]} />;
  }

  return <OperatorHud />;
}

function loadStoredToken(): string | null {
  try {
    return window.localStorage.getItem(SESSION_TOKEN_KEY);
  } catch {
    return null;
  }
}

function OperatorHud() {
  const [authStatus, setAuthStatus] = useState<AuthStatusResponse | null>(null);
  const [isLoadingStatus, setIsLoadingStatus] = useState(true);

  const [sessionToken, setSessionToken] = useState<string | null>(() => loadStoredToken());
  const [settings, setSettings] = useState<FrontendSettings>(() => loadStoredSettings());
  const [viewMode, setViewMode] = useState<ViewMode>(() => loadStoredSettings().defaultViewMode);
  const [isDrawerOpen, setIsDrawerOpen] = useState(false);
  const [drawerTab, setDrawerTab] = useState<'memories' | 'tasks' | 'settings' | null>(null);

  const [incomingCallTopic, setIncomingCallTopic] = useState<string | null>(() => {
    if (typeof window === 'undefined') return null;
    const params = new URLSearchParams(window.location.search);
    if (params.get('incoming_call') === '1') {
      return params.get('topic')?.trim() || 'Scheduled Briefing';
    }
    return null;
  });

  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [isSending, setIsSending] = useState(false);
  const [isBriefingLoading, setIsBriefingLoading] = useState(false);

  const [activeModelLabel, setActiveModelLabel] = useState<string | null>(null);
  const [lastLatencyMs, setLastLatencyMs] = useState<number | null>(null);

  const [stateSnapshot, setStateSnapshot] = useState<StateSnapshot | null>(null);
  const [isLoadingState, setIsLoadingState] = useState(false);
  const [stateError, setStateError] = useState<string | null>(null);
  const [highlightedIds, setHighlightedIds] = useState<Set<string>>(new Set());

  const [isVoiceMuted, setIsVoiceMuted] = useState(false);
  const [voiceState, setVoiceState] = useState<{
    isListening: boolean;
    isWakeArmed: boolean;
    isAwakeCapturing: boolean;
    isTranscribing?: boolean;
    isSpeaking: boolean;
    clapLevel?: number;
    clapCount?: number;
  }>({
    isListening: false,
    isWakeArmed: false,
    isAwakeCapturing: false,
    isTranscribing: false,
    isSpeaking: false,
    clapLevel: 0,
    clapCount: 0,
  });
  const [liveTranscript, setLiveTranscript] = useState('');

  const voiceEngineRef = useRef<ZenVoiceEngine | null>(null);
  const currentAbortControllerRef = useRef<AbortController | null>(null);
  const activeRequestIdRef = useRef(0);
  const latestSendRef = useRef<(text: string) => Promise<void>>(async () => {});
  const isMutedRef = useRef(isVoiceMuted);
  isMutedRef.current = isVoiceMuted;
  const autoSpeakRef = useRef(settings.autoSpeak);
  autoSpeakRef.current = settings.autoSpeak;
  const lastCallSigRef = useRef<string | null>(null);
  const callInitializedRef = useRef(false);
  const settingsSaveTimerRef = useRef<number | null>(null);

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

  useEffect(() => {
    const engine = new ZenVoiceEngine({
      onTranscriptUpdate: (text) => setLiveTranscript(text),
      onFinalCommand: (cmd) => {
        void latestSendRef.current(cmd);
      },
      onStateChange: (next) => setVoiceState(next),
    });
    engine.updateVoiceSettings({
      voiceName: settings.voiceName,
      rate: settings.speechRate !== DEFAULT_SETTINGS.speechRate ? settings.speechRate : undefined,
      pitch: settings.speechPitch !== DEFAULT_SETTINGS.speechPitch ? settings.speechPitch : undefined,
      silenceTimeoutMs: settings.silenceTimeoutMs,
    });
    engine.setSttMode(settings.sttMode ?? 'browser');
    engine.setTriggerWord(settings.triggerWord ?? 'zengo');
    voiceEngineRef.current = engine;
    hydratePiperTts();

    return () => {
      engine.dispose();
    };
  }, []);

  useEffect(() => {
    voiceEngineRef.current?.updateVoiceSettings({
      voiceName: settings.voiceName,
      rate: settings.speechRate !== DEFAULT_SETTINGS.speechRate ? settings.speechRate : undefined,
      pitch: settings.speechPitch !== DEFAULT_SETTINGS.speechPitch ? settings.speechPitch : undefined,
      silenceTimeoutMs: settings.silenceTimeoutMs,
    });
    voiceEngineRef.current?.setSttMode(settings.sttMode ?? 'browser');
    voiceEngineRef.current?.setTriggerWord(settings.triggerWord ?? 'zengo');
    persistClientSettings(settings);
  }, [settings]);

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
        if (snapshot.settings) {
          setSettings((prev) => {
            const merged = normalizeSettings({ ...prev, ...snapshot.settings });
            persistClientSettings(merged);
            return merged;
          });
        }
        if (newlyCreatedIds && newlyCreatedIds.length > 0) {
          highlightNewRecords(newlyCreatedIds);
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Unable to sync /api/state.';
        const status = (err as Error & { status?: number })?.status;
        setStateError(msg);
        if (status === 401 || msg.toLowerCase().includes('unauthorized')) {
          try {
            window.localStorage.removeItem(SESSION_TOKEN_KEY);
          } catch {
            // Ignore
          }
          setSessionToken(null);
        }
      } finally {
        setIsLoadingState(false);
      }
    },
    [sessionToken, highlightNewRecords],
  );

  // Hydrate authenticated session state on initial mount without flashing AuthGate
  useEffect(() => {
    if (sessionToken) {
      void refreshState(sessionToken);
    }
  }, []);

  async function handleUnlock(passcode: string) {
    const auth = await authenticatePasscode(passcode);
    try {
      window.localStorage.setItem(SESSION_TOKEN_KEY, auth.token);
    } catch {
      // Ignore
    }
    setSessionToken(auth.token);
    setMessages([]);
    await refreshState(auth.token);
  }

  async function handleSetupPasscode(passcode: string) {
    const auth = await setupInitialPasscode(passcode);
    try {
      window.localStorage.setItem(SESSION_TOKEN_KEY, auth.token);
    } catch {
      // Ignore
    }
    setSessionToken(auth.token);
    setMessages([]);
    await loadAuthStatus();
    await refreshState(auth.token);
  }

  async function handleLock() {
    voiceEngineRef.current?.armWakeMode(false);
    voiceEngineRef.current?.stopSpeaking();
    const tokenToRevoke = sessionToken;
    try {
      window.localStorage.removeItem(SESSION_TOKEN_KEY);
    } catch {
      // Ignore
    }
    setSessionToken(null);
    setStateSnapshot(null);
    setStateError(null);
    setIsDrawerOpen(false);
    setMessages([]);
    if (tokenToRevoke) {
      await logoutSession(tokenToRevoke);
    }
    await loadAuthStatus();
  }

  const executeHudCommands = useCallback((commands: HudCommand[] = []) => {
    for (const cmd of commands) {
      if (!cmd || !cmd.type) continue;
      switch (cmd.type) {
        case 'open_settings':
          setDrawerTab('settings');
          setIsDrawerOpen(true);
          break;
        case 'close_settings':
          setIsDrawerOpen(false);
          break;
        case 'open_memories':
          setDrawerTab('memories');
          setIsDrawerOpen(true);
          break;
        case 'open_reminders':
        case 'open_calls':
          setDrawerTab('tasks');
          setIsDrawerOpen(true);
          break;
        case 'mute_voice':
          setIsVoiceMuted(true);
          voiceEngineRef.current?.stopSpeaking();
          break;
        case 'unmute_voice':
          setIsVoiceMuted(false);
          break;
        case 'clear_chat':
          setMessages([]);
          break;
        case 'update_setting':
          if (cmd.settings && typeof cmd.settings === 'object') {
            setSettings((prev) => {
              const next = normalizeSettings({ ...prev, ...cmd.settings });
              persistClientSettings(next);
              return next;
            });
          } else if (cmd.key) {
            setSettings((prev) => {
              const next = normalizeSettings({ ...prev, [cmd.key as string]: cmd.value });
              persistClientSettings(next);
              return next;
            });
          }
          break;
        default:
          break;
      }
    }
  }, []);

  const handleCancelActiveCycle = useCallback(() => {
    activeRequestIdRef.current += 1;
    currentAbortControllerRef.current?.abort();
    currentAbortControllerRef.current = null;
    setIsSending(false);
    voiceEngineRef.current?.cancelActiveCycle();
  }, []);

  const handleSendMessage = useCallback(
    async (text: string) => {
      if (!sessionToken || !text.trim()) return;

      const requestId = ++activeRequestIdRef.current;
      currentAbortControllerRef.current?.abort();
      const controller = new AbortController();
      currentAbortControllerRef.current = controller;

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
          controller.signal,
        )) as Awaited<ReturnType<typeof sendAgentMessage>> & { state?: StateSnapshot | null };

        if (requestId !== activeRequestIdRef.current) return;

        const logs = response.tool_logs ?? response.toolLogs ?? [];
        const routerLog = logs.find((l) => l.tool === 'brain_router');
        if (routerLog) {
          const provider = String(routerLog.result?.provider ?? '').toUpperCase();
          const model = String(routerLog.result?.model ?? '');
          const latency = routerLog.durationMs ?? routerLog.duration_ms;
          if (model) setActiveModelLabel(`${provider} · ${model}`);
          if (typeof latency === 'number') setLastLatencyMs(latency);
        } else if (response.brain) {
          setActiveModelLabel(response.brain);
        }

        const assistantMsg: ChatMessage = {
          id: `msg_a_${Date.now()}`,
          role: 'assistant',
          source: 'agent',
          content: response.reply,
          timestamp: response.timestamp ?? new Date().toISOString(),
          tool_logs: logs,
          brain: response.brain,
        };
        setMessages((prev) => [...prev, assistantMsg]);

        if (isLongExplanation(response.reply)) {
          setViewMode('conversation');
        }

        if (response.hudCommands && response.hudCommands.length > 0) {
          executeHudCommands(response.hudCommands);
        }

        const shouldMute = isMutedRef.current || !autoSpeakRef.current;
        voiceEngineRef.current?.speak(response.reply, shouldMute);

        const createdIds: string[] = [];
        for (const log of logs) {
          if (log.status !== 'ok') continue;
          const taskObj = log.result?.task as { id?: string } | undefined;
          const memObj = log.result?.memory as { id?: string } | undefined;
          if (taskObj?.id) createdIds.push(taskObj.id);
          if (memObj?.id) createdIds.push(memObj.id);
        }

        if (response.distilledMemories && response.distilledMemories.length > 0) {
          for (const m of response.distilledMemories) {
            if (m?.id) createdIds.push(m.id);
          }
        }

        if (response.state) {
          setStateSnapshot(response.state);
          highlightNewRecords(createdIds);
        } else if (
          logs.some((l) => l.tool !== 'brain_router') ||
          (response.distilledMemories && response.distilledMemories.length > 0)
        ) {
          await refreshState(sessionToken, createdIds);
        }
      } catch (err) {
        if (
          (err instanceof Error && err.name === 'AbortError') ||
          requestId !== activeRequestIdRef.current
        ) {
          return;
        }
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
        if (requestId === activeRequestIdRef.current) {
          setIsSending(false);
        }
        if (currentAbortControllerRef.current === controller) {
          currentAbortControllerRef.current = null;
        }
      }
    },
    [sessionToken, messages, refreshState, highlightNewRecords, executeHudCommands],
  );

  latestSendRef.current = handleSendMessage;

  async function handleTriggerBriefing() {
    if (!sessionToken || isBriefingLoading) return;
    setIsBriefingLoading(true);

    try {
      const data = await triggerHudBriefing(sessionToken);
      const briefingMessage: ChatMessage = {
        id: `msg_cron_${Date.now()}`,
        role: 'assistant',
        source: 'cron-briefing',
        timestamp: data.briefing.generatedAt,
        content: data.briefing.briefingText,
        tool_logs: [data.tool_log],
      };
      setMessages((prev) => [...prev, briefingMessage]);
      if (isLongExplanation(data.briefing.briefingText)) {
        setViewMode('conversation');
      }
      const shouldMute = isMutedRef.current || !autoSpeakRef.current;
      voiceEngineRef.current?.speak(data.briefing.briefingText, shouldMute);
      await refreshState();
    } catch (err) {
      const errMessage: ChatMessage = {
        id: `msg_cron_err_${Date.now()}`,
        role: 'assistant',
        source: 'system',
        timestamp: new Date().toISOString(),
        content: `Briefing trigger failed: ${
          err instanceof Error ? err.message : 'Unauthorized request.'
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

  async function handleSaveSystemPrompt(prompt: string) {
    if (!sessionToken) return;
    await saveSystemPromptApi(sessionToken, prompt);
    await refreshState();
  }

  async function handleResetSystemPrompt() {
    if (!sessionToken) return;
    await resetSystemPromptApi(sessionToken);
    await refreshState();
  }

  async function handleTestMacrodroidRing(webhookUrl?: string) {
    if (!sessionToken) return;
    await testMacrodroidRingApi(sessionToken, webhookUrl);
  }

  function clearIncomingCallUrl() {
    try {
      const url = new URL(window.location.href);
      url.searchParams.delete('incoming_call');
      url.searchParams.delete('topic');
      window.history.replaceState({}, '', url.pathname + url.search + url.hash);
    } catch {
      // Ignore
    }
  }

  function handleAnswerIncomingCall() {
    const topic = incomingCallTopic || 'Scheduled Briefing';
    setIncomingCallTopic(null);
    clearIncomingCallUrl();
    void resolveConsistentMaleVoice();

    const briefingText = `K, this is your scheduled call regarding: ${topic}. I am listening whenever you are ready.`;
    setMessages((prev) => [
      ...prev,
      {
        id: `msg_incoming_${Date.now()}`,
        role: 'assistant',
        source: 'system',
        timestamp: new Date().toISOString(),
        content: briefingText,
      },
    ]);

    void voiceEngineRef.current?.armWakeMode(true);
    voiceEngineRef.current?.speak(briefingText, isMutedRef.current, true);
  }

  function handleDismissIncomingCall() {
    setIncomingCallTopic(null);
    clearIncomingCallUrl();
  }

  function handleUpdateSettings(patch: Partial<FrontendSettings>) {
    setSettings((prev) => {
      const next = normalizeSettings({ ...prev, ...patch });
      persistClientSettings(next);
      if (sessionToken) {
        if (settingsSaveTimerRef.current) window.clearTimeout(settingsSaveTimerRef.current);
        settingsSaveTimerRef.current = window.setTimeout(() => {
          void saveSettingsApi(sessionToken, next).catch(() => {});
        }, 300);
      }
      return next;
    });
  }

  const handleCallRoomUpdate = useCallback(
    (call: CallRoomSnapshot | null) => {
      if (!call) return;
      const msgCount = Array.isArray(call.messages) ? call.messages.length : 0;
      const sig = `${call.room_id}:${call.status}:${msgCount}`;

      if (!callInitializedRef.current) {
        callInitializedRef.current = true;
        lastCallSigRef.current = sig;
        return;
      }

      if (sig === lastCallSigRef.current) return;
      lastCallSigRef.current = sig;

      const lastMsg = msgCount > 0 ? call.messages[msgCount - 1] : null;
      let alertText = '';

      if (call.status === 'replied' && lastMsg?.role === 'guest') {
        alertText = `Update from your call room: ${call.recipientName} replied: "${lastMsg.content}"`;
      } else if (call.status === 'completed') {
        alertText = call.summary
          ? `Call room update: ${call.summary}`
          : `Call room update: Call with ${call.recipientName} has concluded.`;
      }

      if (!alertText) return;

      const alertMsg: ChatMessage = {
        id: `msg_call_${Date.now()}`,
        role: 'assistant',
        source: 'system',
        timestamp: new Date().toISOString(),
        content: alertText,
      };
      setMessages((prev) => [...prev, alertMsg]);

      const shouldMute = isMutedRef.current || !autoSpeakRef.current;
      voiceEngineRef.current?.speak(alertText, shouldMute);

      if (call.status === 'completed') {
        void refreshState();
      }
    },
    [refreshState],
  );

  // Instant Guest Call Room Sync: Supabase Realtime + 3-second polling fallback
  useEffect(() => {
    if (!sessionToken) return;

    let cancelled = false;
    const pollLatest = async () => {
      try {
        const res = await fetchLatestCallRoom(sessionToken);
        if (!cancelled) handleCallRoomUpdate(res.call);
      } catch {
        // Ignore transient polling errors
      }
    };

    void pollLatest();
    const pollTimer = window.setInterval(() => {
      void pollLatest();
    }, 3000);

    let realtimeClient: ReturnType<typeof createClient> | null = null;
    let channel: any = null;

    if (authStatus?.realtime?.supabaseUrl && authStatus?.realtime?.supabaseAnonKey) {
      try {
        realtimeClient = createClient(
          authStatus.realtime.supabaseUrl,
          authStatus.realtime.supabaseAnonKey,
          { auth: { persistSession: false } },
        );
        channel = realtimeClient
          .channel('zen-call-rooms-hud')
          .on(
            'postgres_changes',
            { event: '*', schema: 'public', table: 'zen_call_rooms' },
            (payload: any) => {
              const row = payload?.new;
              if (!row?.room_id) return;
              const messagesList = Array.isArray(row.messages) ? row.messages : [];
              handleCallRoomUpdate({
                id: row.room_id,
                room_id: row.room_id,
                recipientName: row.recipient_name || 'Guest',
                recipientEmail: row.recipient_email || '',
                purpose: row.purpose || '',
                status: row.status || 'active',
                messages: messagesList,
                summary: row.summary || null,
                updatedAt: row.updated_at || null,
              });
            },
          )
          .subscribe();
      } catch {
        // Fallback polling remains active
      }
    }

    return () => {
      cancelled = true;
      window.clearInterval(pollTimer);
      if (channel && realtimeClient) {
        void realtimeClient.removeChannel(channel);
      }
    };
  }, [sessionToken, authStatus?.realtime, handleCallRoomUpdate]);

  const isUnlocked = Boolean(sessionToken);
  const brainLabel = authStatus?.telemetry.brain ?? 'STANDBY';
  const storageLabel = authStatus?.telemetry.storage ?? 'IN-MEMORY';

  return (
    <div className="hud-grid-bg flex h-dvh flex-col overflow-hidden bg-black text-zinc-100">
      <TopTelemetryBar
        brainLabel={brainLabel}
        activeModelLabel={activeModelLabel}
        lastLatencyMs={lastLatencyMs}
        storageLabel={storageLabel}
        isUnlocked={isUnlocked}
        isBriefingLoading={isBriefingLoading}
        clapLevel={voiceState.clapLevel ?? 0}
        clapCount={voiceState.clapCount ?? 0}
        isWakeArmed={voiceState.isWakeArmed}
        viewMode={viewMode}
        isDrawerOpen={isDrawerOpen}
        pendingCount={stateSnapshot?.stats.pendingTasks ?? 0}
        memoryCount={stateSnapshot?.stats.totalMemories ?? 0}
        onToggleViewMode={() => setViewMode((m) => (m === 'hud' ? 'conversation' : 'hud'))}
        onToggleDrawer={() => setIsDrawerOpen((o) => !o)}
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
          <CommandConsole
            messages={messages}
            isSending={isSending}
            onSendMessage={handleSendMessage}
            voiceState={voiceState}
            liveTranscript={liveTranscript}
            isVoiceMuted={isVoiceMuted}
            viewMode={viewMode}
            wordRevealSpeedMs={settings.wordRevealSpeedMs}
            onTriggerListen={() => {
              handleCancelActiveCycle();
              voiceEngineRef.current?.triggerImmediateListen();
            }}
            onSubmitVoiceCapture={() => voiceEngineRef.current?.submitManualVoiceCapture()}
            onCancelCycle={handleCancelActiveCycle}
            onToggleWakeMode={() => voiceEngineRef.current?.armWakeMode(!voiceState.isWakeArmed)}
            onToggleMute={() => {
              const next = !isVoiceMuted;
              setIsVoiceMuted(next);
              if (next) voiceEngineRef.current?.stopSpeaking();
            }}
          />

          <DataDrawer
            isOpen={isDrawerOpen}
            requestedTab={drawerTab}
            onClose={() => {
              setIsDrawerOpen(false);
              setDrawerTab(null);
            }}
            state={stateSnapshot}
            isLoading={isLoadingState}
            error={stateError}
            highlightedIds={highlightedIds}
            settings={settings}
            appUrl={authStatus?.appUrl}
            onUpdateSettings={handleUpdateSettings}
            onTestMacrodroidRing={handleTestMacrodroidRing}
            onSaveSystemPrompt={handleSaveSystemPrompt}
            onResetSystemPrompt={handleResetSystemPrompt}
            onRefresh={() => void refreshState()}
            onToggleTask={handleToggleTask}
            onDeleteTask={handleDeleteTask}
            onDeleteMemory={handleDeleteMemory}
          />

          {incomingCallTopic && (
            <IncomingCallOverlay
              topic={incomingCallTopic}
              onAnswer={handleAnswerIncomingCall}
              onDismiss={handleDismissIncomingCall}
            />
          )}
        </>
      )}
    </div>
  );
}
