import { FormEvent, KeyboardEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, ChevronRight, Mic, Radio, Send, Terminal, Volume2, VolumeX, X } from 'lucide-react';
import type { ChatMessage, ToolLog, ViewMode } from '../types/zen';
import { ToolExecutionCard } from './ToolExecutionCard';
import { WordRevealText } from './WordRevealText';
import { ZenVisualizer } from './ZenVisualizer';

interface VoiceStateProps {
  isListening: boolean;
  isWakeArmed: boolean;
  isAwakeCapturing: boolean;
  isTranscribing?: boolean;
  isSpeaking: boolean;
  clapLevel?: number;
  clapCount?: number;
}

interface CommandConsoleProps {
  messages: ChatMessage[];
  isSending: boolean;
  onSendMessage: (text: string) => Promise<void>;
  voiceState: VoiceStateProps;
  liveTranscript: string;
  isVoiceMuted: boolean;
  viewMode: ViewMode;
  wordRevealSpeedMs: number;
  onTriggerListen: () => void;
  onSubmitVoiceCapture?: () => void;
  onCancelCycle?: () => void;
  onToggleWakeMode: () => void;
  onToggleMute: () => void;
}

function formatTime(iso: string): string {
  try {
    return new Date(iso).toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    });
  } catch {
    return '--:--:--';
  }
}

export function CommandConsole({
  messages,
  isSending,
  onSendMessage,
  voiceState,
  liveTranscript,
  isVoiceMuted,
  viewMode,
  wordRevealSpeedMs,
  onTriggerListen,
  onSubmitVoiceCapture,
  onCancelCycle,
  onToggleWakeMode,
  onToggleMute,
}: CommandConsoleProps) {
  const [input, setInput] = useState('');
  const [execLogExpanded, setExecLogExpanded] = useState(false);
  const scrollEndRef = useRef<HTMLDivElement | null>(null);
  const hudScrollRef = useRef<HTMLDivElement | null>(null);
  const [hudMaskStyle, setHudMaskStyle] = useState<string>('none');

  const updateHudFadeMask = useCallback(() => {
    const el = hudScrollRef.current;
    if (!el) {
      setHudMaskStyle('none');
      return;
    }
    const { scrollTop, scrollHeight, clientHeight } = el;
    const isOverflowing = scrollHeight > clientHeight + 2;
    if (!isOverflowing) {
      setHudMaskStyle('none');
      return;
    }

    const canScrollUp = scrollTop > 4;
    const canScrollDown = scrollTop + clientHeight < scrollHeight - 4;
    const topStop = canScrollUp ? 'transparent 0%, black 18%' : 'black 0%';
    const bottomStop = canScrollDown ? 'black 82%, transparent 100%' : 'black 100%';
    setHudMaskStyle(`linear-gradient(to bottom, ${topStop}, ${bottomStop})`);
  }, []);

  useEffect(() => {
    if (viewMode === 'conversation') {
      scrollEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [messages, isSending, viewMode]);

  const latestAssistantMessage = useMemo(() => {
    for (let i = messages.length - 1; i >= 0; i--) {
      if (messages[i].role === 'assistant') {
        return messages[i];
      }
    }
    return null;
  }, [messages]);

  const latestExecLogs = useMemo(() => {
    const logs = latestAssistantMessage?.tool_logs ?? [];
    return logs.filter((l) => l.tool !== 'brain_router');
  }, [latestAssistantMessage]);

  function formatExecChip(log: ToolLog): string {
    const ok = log.status === 'ok' && log.result?.ok !== false;
    const prefix = ok ? '✓' : '✗';
    if (!ok) {
      const errMsg = typeof log.result?.error === 'string' ? log.result.error : 'ERR';
      return `${prefix} ${log.tool} → ${errMsg.slice(0, 32)}`;
    }
    if (log.tool === 'dispatch_call_room' && typeof log.result?.room_id === 'string') {
      return `${prefix} ${log.tool} → ${log.result.room_id}`;
    }
    if (log.tool === 'save_memory' && typeof log.result?.id === 'string') {
      return `${prefix} ${log.tool} → #${log.result.id.slice(0, 6)}`;
    }
    if (log.tool === 'create_reminder' && log.result?.reminder && typeof (log.result.reminder as { id?: string }).id === 'string') {
      return `${prefix} ${log.tool} → #${String((log.result.reminder as { id?: string }).id).slice(0, 6)}`;
    }
    if (log.tool === 'update_console_setting' && typeof log.result?.key === 'string') {
      return `${prefix} ${log.tool} → ${log.result.key}`;
    }
    if (log.tool === 'control_hud_console' && typeof log.result?.action === 'string') {
      return `${prefix} ${log.tool} → ${log.result.action}`;
    }
    return `${prefix} ${log.tool}`;
  }

  useEffect(() => {
    if (viewMode !== 'hud') return;
    updateHudFadeMask();
    const el = hudScrollRef.current;
    if (!el) return;

    const ro = new ResizeObserver(() => updateHudFadeMask());
    ro.observe(el);
    const mo = new MutationObserver(() => updateHudFadeMask());
    mo.observe(el, { childList: true, subtree: true, characterData: true });

    return () => {
      ro.disconnect();
      mo.disconnect();
    };
  }, [viewMode, latestAssistantMessage?.id, updateHudFadeMask]);

  async function submitText(text: string) {
    const trimmed = text.trim();
    if (!trimmed || isSending) return;
    setInput('');
    await onSendMessage(trimmed);
  }

  function handleFormSubmit(e: FormEvent) {
    e.preventDefault();
    if (voiceState.isAwakeCapturing) {
      onSubmitVoiceCapture?.();
      return;
    }
    void submitText(input);
  }

  function handleKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      void submitText(input);
    }
  }

  const displayedValue = voiceState.isAwakeCapturing ? liveTranscript : input;
  const isHudMode = viewMode === 'hud';

  return (
    <section
      aria-label="ZEN HUD Stage"
      className="flex min-h-0 flex-1 flex-col bg-black"
    >
      {/* Main Center Stage: Switches smoothly between Clean HUD Mode and Conversation Mode */}
      <div className="relative flex min-h-0 flex-1 flex-col lg:flex-row overflow-hidden">
        {/* Visualizer Column (Centered in HUD Mode, Aside in Conversation Mode) */}
        <div
          className={`flex flex-col items-center justify-center transition-all duration-500 ease-out ${
            isHudMode
              ? 'flex-1 px-4 py-4'
              : 'shrink-0 border-b lg:border-b-0 lg:border-r border-zinc-900 bg-black px-6 py-4 lg:w-72 xl:w-80'
          }`}
        >
          <ZenVisualizer
            isWakeArmed={voiceState.isWakeArmed}
            isAwakeCapturing={voiceState.isAwakeCapturing}
            isSpeaking={voiceState.isSpeaking}
            isThinking={isSending}
            clapLevel={voiceState.clapLevel ?? 0}
            compact={!isHudMode}
          />

          {/* Subtle Collapsible Monochrome SYS // EXEC LOG Badge */}
          {isHudMode && latestExecLogs.length > 0 && !isSending && (
            <div className="mt-3 w-full max-w-2xl px-3">
              <div className="flex flex-col items-center">
                <button
                  type="button"
                  onClick={() => setExecLogExpanded((prev) => !prev)}
                  className="inline-flex items-center gap-2 border border-zinc-800 bg-zinc-950 px-2.5 py-1 font-mono text-[10px] tracking-wider text-zinc-400 transition-colors hover:border-zinc-600 hover:text-zinc-200"
                >
                  <Terminal className="h-3 w-3 text-zinc-500" aria-hidden="true" />
                  <span className="uppercase text-zinc-300">SYS // EXEC LOG</span>
                  <span className="text-zinc-600">·</span>
                  <span className="truncate max-w-[260px] text-zinc-400">
                    {latestExecLogs.map(formatExecChip).join(' | ')}
                  </span>
                  {execLogExpanded ? (
                    <ChevronDown className="h-3 w-3 text-zinc-500" />
                  ) : (
                    <ChevronRight className="h-3 w-3 text-zinc-500" />
                  )}
                </button>

                {execLogExpanded && (
                  <div className="mt-2 w-full space-y-1.5 text-left">
                    {latestExecLogs.map((log) => (
                      <ToolExecutionCard key={log.id} log={log} />
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Clean HUD Mode: Word-by-word reveal inside fixed-height scroll-fade viewport */}
          {isHudMode && (
            <div
              ref={hudScrollRef}
              onScroll={updateHudFadeMask}
              style={{
                maskImage: hudMaskStyle,
                WebkitMaskImage: hudMaskStyle,
              }}
              className="mt-5 w-full max-w-2xl max-h-36 sm:max-h-44 overflow-y-auto px-3 py-2 text-center"
            >
              {isSending ? (
                <div className="font-mono text-xs tracking-[0.2em] uppercase text-zinc-400 animate-pulse">
                  PROCESSING…
                </div>
              ) : latestAssistantMessage ? (
                <WordRevealText
                  key={latestAssistantMessage.id}
                  text={latestAssistantMessage.content}
                  speedMs={wordRevealSpeedMs}
                  className="text-sm sm:text-base leading-relaxed text-zinc-200 font-normal"
                />
              ) : null}
            </div>
          )}
        </div>

        {/* Conversation Mode: Active Session Feed */}
        {!isHudMode && (
          <div className="flex-1 overflow-y-auto px-4 py-5 sm:px-8 transition-opacity duration-300">
            <div className="mx-auto flex max-w-3xl flex-col gap-5">
              {messages.length === 0 && !isSending ? (
                <div className="py-16 text-center font-mono text-xs tracking-widest uppercase text-zinc-600">
                  SESSION READY // NO MESSAGES
                </div>
              ) : (
                messages.map((msg) => {
                  const isUser = msg.role === 'user';
                  return (
                    <article
                      key={msg.id}
                      className={`flex flex-col gap-1.5 ${isUser ? 'items-end' : 'items-start'}`}
                    >
                      <div className="flex items-center gap-2 font-mono text-[10px] tracking-wider tabular-nums text-zinc-500 uppercase">
                        <span className={isUser ? 'text-zinc-300' : 'text-zinc-100'}>
                          {isUser ? 'K' : msg.source === 'cron-briefing' ? 'ZEN · BRIEFING' : 'ZEN'}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>{formatTime(msg.timestamp)}</span>
                      </div>

                      <div
                        className={`w-full max-w-[92%] sm:max-w-[85%] border px-4 py-3 text-sm leading-relaxed ${
                          isUser
                            ? 'border-zinc-700 bg-zinc-950 text-zinc-100'
                            : 'border-zinc-800/90 bg-black text-zinc-200'
                        }`}
                      >
                        <div className="whitespace-pre-wrap break-words">{msg.content}</div>

                        {msg.tool_logs && msg.tool_logs.length > 0 && (
                          <div className="mt-3 space-y-2 border-t border-zinc-800/80 pt-3">
                            <div className="font-mono text-[10px] tracking-wider uppercase text-zinc-500">
                              EXECUTION LOG ({msg.tool_logs.length})
                            </div>
                            {msg.tool_logs.map((log) => (
                              <ToolExecutionCard key={log.id} log={log} />
                            ))}
                          </div>
                        )}
                      </div>
                    </article>
                  );
                })
              )}

              {isSending && (
                <div className="flex flex-col items-start gap-1.5">
                  <div className="font-mono text-[10px] tracking-wider uppercase text-zinc-400">
                    ZEN · PROCESSING
                  </div>
                  <div className="border border-zinc-800 bg-black px-4 py-3 font-mono text-xs text-zinc-400">
                    Thinking…
                  </div>
                </div>
              )}

              <div ref={scrollEndRef} />
            </div>
          </div>
        )}
      </div>

      {/* Bottom-Center Controls & Live Typing Transcript (NO silence countdown bar) */}
      <div className="shrink-0 px-4 pt-2 pb-5 sm:px-6">
        <div className="mx-auto max-w-2xl">
          {/* Centered Wake Mode & Mute Toggles */}
          <div className="mb-2.5 flex flex-wrap items-center justify-center gap-2 font-mono text-[10px] tracking-wider uppercase">
            <button
              type="button"
              onClick={onToggleWakeMode}
              className={`inline-flex h-7 items-center gap-1.5 border px-3 transition-colors focus-visible:outline-1 focus-visible:outline-zinc-400 ${
                voiceState.isAwakeCapturing
                  ? 'border-zinc-200 bg-zinc-900 text-white'
                  : voiceState.isWakeArmed
                    ? 'border-zinc-500 bg-zinc-950 text-zinc-200'
                    : 'border-zinc-800 bg-black text-zinc-500 hover:border-zinc-600 hover:text-zinc-300'
              }`}
            >
              <Radio className={`h-3 w-3 ${voiceState.isAwakeCapturing ? 'animate-pulse text-white' : ''}`} />
              <span>
                {voiceState.isAwakeCapturing
                  ? 'CAPTURING VOICE'
                  : voiceState.isWakeArmed
                    ? 'WAKE: ARMED'
                    : 'WAKE: OFF'}
              </span>
            </button>

            <button
              type="button"
              onClick={onToggleMute}
              className={`inline-flex h-7 items-center gap-1.5 border px-3 transition-colors focus-visible:outline-1 focus-visible:outline-zinc-400 ${
                isVoiceMuted
                  ? 'border-zinc-800 bg-black text-zinc-500 hover:border-zinc-600 hover:text-zinc-300'
                  : 'border-zinc-600 bg-zinc-950 text-zinc-200 hover:border-zinc-400'
              }`}
            >
              {isVoiceMuted ? (
                <VolumeX className="h-3 w-3" />
              ) : (
                <Volume2 className="h-3 w-3" />
              )}
              <span>
                {isVoiceMuted ? 'VOICE: MUTED' : voiceState.isSpeaking ? 'VOICE: SPEAKING' : 'VOICE: ON'}
              </span>
            </button>

            <span className="hidden sm:inline-block px-2 text-zinc-600">ALT+Z</span>

            {(voiceState.isAwakeCapturing ||
              voiceState.isTranscribing ||
              isSending ||
              voiceState.isSpeaking) && (
              <button
                type="button"
                onClick={onCancelCycle}
                title="Cancel active voice/request cycle"
                className="inline-flex h-7 items-center gap-1 border border-red-500/60 bg-red-950/30 px-2.5 text-red-300 transition-colors hover:border-red-400 hover:text-white"
              >
                <X className="h-3 w-3" aria-hidden="true" />
                <span>
                  {voiceState.isTranscribing
                    ? 'TRANSCRIBING · CANCEL'
                    : voiceState.isAwakeCapturing
                      ? 'LISTENING · CANCEL'
                      : isSending
                        ? 'THINKING · CANCEL'
                        : 'SPEAKING · STOP'}
                </span>
              </button>
            )}
          </div>

          {/* Input Box with Live Typing Transcript Stream */}
          <form onSubmit={handleFormSubmit} className="flex items-end gap-2">
            <button
              type="button"
              onClick={
                voiceState.isAwakeCapturing || voiceState.isTranscribing
                  ? onCancelCycle
                  : onTriggerListen
              }
              title={
                voiceState.isAwakeCapturing || voiceState.isTranscribing
                  ? 'Cancel voice capture'
                  : 'Speak now (Alt + Z)'
              }
              aria-label={
                voiceState.isAwakeCapturing || voiceState.isTranscribing
                  ? 'Cancel voice capture'
                  : 'Speak now'
              }
              className={`flex h-11 shrink-0 items-center justify-center gap-1.5 border px-3 transition-colors focus-visible:outline-1 focus-visible:outline-zinc-400 ${
                voiceState.isTranscribing
                  ? 'border-red-400/70 bg-red-950/30 text-red-200 animate-pulse'
                  : voiceState.isAwakeCapturing
                    ? 'border-zinc-200 bg-zinc-900 text-white animate-pulse'
                    : 'border-zinc-800 bg-zinc-950 text-zinc-400 hover:border-zinc-500 hover:text-zinc-100'
              }`}
            >
              <Mic className="h-4 w-4" aria-hidden="true" />
              {(voiceState.isAwakeCapturing || voiceState.isTranscribing || isSending || voiceState.isSpeaking) && (
                <span className="hidden sm:inline font-mono text-[10px] uppercase tracking-wider">
                  {voiceState.isTranscribing
                    ? 'Transcribing…'
                    : voiceState.isAwakeCapturing
                      ? 'Listening…'
                      : isSending
                        ? 'Thinking…'
                        : 'Speaking…'}
                </span>
              )}
            </button>

            <div className="relative flex-1">
              {voiceState.isAwakeCapturing ? (
                <div
                  aria-live="polite"
                  aria-label="Live voice transcript"
                  className="flex min-h-11 max-h-32 w-full items-center overflow-y-auto border border-zinc-400 bg-zinc-950 px-3.5 py-2.5 text-sm text-zinc-100"
                >
                  <span className="whitespace-pre-wrap break-words">
                    {liveTranscript || (
                      <span className="text-zinc-500">Listening…</span>
                    )}
                    <span
                      aria-hidden="true"
                      className="zen-cursor ml-0.5 inline-block h-4 w-[2px] translate-y-[2px] bg-zinc-100"
                    />
                  </span>
                </div>
              ) : (
                <textarea
                  rows={1}
                  value={displayedValue}
                  onChange={(e) => setInput(e.target.value)}
                  onKeyDown={handleKeyDown}
                  placeholder="Command ZEN or press Alt+Z…"
                  aria-label="Command input"
                  className="min-h-11 max-h-32 w-full resize-none border border-zinc-800 bg-zinc-950 px-3.5 py-2.5 text-sm text-zinc-100 placeholder:text-zinc-600 focus:border-zinc-400 focus:outline-none"
                />
              )}
            </div>

            <button
              type="submit"
              disabled={(!displayedValue.trim() && !voiceState.isAwakeCapturing) || isSending}
              aria-label="Send command"
              className="flex h-11 shrink-0 items-center justify-center gap-2 bg-zinc-100 px-4 font-mono text-xs font-semibold uppercase tracking-wider text-black transition-colors hover:bg-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-zinc-300 disabled:cursor-not-allowed disabled:opacity-35 whitespace-nowrap"
            >
              <Send className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="hidden sm:inline">SEND</span>
            </button>
          </form>
        </div>
      </div>
    </section>
  );
}
