import { FormEvent, KeyboardEvent, useEffect, useRef, useState } from 'react';
import { Mic, Radio, Send, Terminal, Volume2, VolumeX } from 'lucide-react';
import type { ChatMessage } from '../types/jarvis';
import { ToolExecutionCard } from './ToolExecutionCard';

interface VoiceStateProps {
  isListening: boolean;
  isWakeArmed: boolean;
  isAwakeCapturing: boolean;
  isSpeaking: boolean;
}

interface CommandConsoleProps {
  messages: ChatMessage[];
  isSending: boolean;
  onSendMessage: (text: string) => Promise<void>;
  voiceState: VoiceStateProps;
  liveTranscript: string;
  isVoiceMuted: boolean;
  onTriggerListen: () => void;
  onToggleWakeMode: () => void;
  onToggleMute: () => void;
}

const STARTER_PROMPTS = [
  {
    label: 'Run Briefing',
    prompt: 'Give me my status briefing',
  },
  {
    label: 'Create High-Priority Task',
    prompt: 'Create a high priority task to verify Vercel environment variables tomorrow',
  },
  {
    label: 'Save Preference Memory',
    prompt: 'Remember my work preference: async status updates before 10am',
  },
  {
    label: 'Multi-Tool Command',
    prompt: 'Remember I deploy on Fridays and create a medium priority task to test cron briefing today',
  },
];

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
  onTriggerListen,
  onToggleWakeMode,
  onToggleMute,
}: CommandConsoleProps) {
  const [input, setInput] = useState('');
  const scrollEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    scrollEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, isSending]);

  async function submitText(text: string) {
    const trimmed = text.trim();
    if (!trimmed || isSending) return;
    setInput('');
    await onSendMessage(trimmed);
  }

  function handleFormSubmit(e: FormEvent) {
    e.preventDefault();
    void submitText(input);
  }

  function handleKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      void submitText(input);
    }
  }

  // Show live voice capture directly inside the input box when actively speaking
  const displayedValue = voiceState.isAwakeCapturing ? liveTranscript : input;

  return (
    <section
      aria-label="Command Console"
      className="flex min-h-0 flex-1 flex-col bg-[#090D16]"
    >
      {/* Console Header */}
      <div className="flex shrink-0 items-center justify-between border-b border-slate-800/80 px-4 py-3 sm:px-6">
        <div className="flex items-center gap-2">
          <Terminal className="h-4 w-4 text-cyan-400" aria-hidden="true" />
          <h2 className="font-display text-sm font-semibold tracking-tight text-slate-100">
            Command Console
          </h2>
        </div>
        <div className="font-mono text-[11px] tabular-nums text-slate-500">
          {messages.length} {messages.length === 1 ? 'entry' : 'entries'} · POST /api/agent
        </div>
      </div>

      {/* Conversation Stream */}
      <div className="flex-1 overflow-y-auto px-4 py-5 sm:px-6">
        <div className="mx-auto flex max-w-3xl flex-col gap-5">
          {messages.map((msg) => {
            const isUser = msg.role === 'user';
            return (
              <article
                key={msg.id}
                className={`flex flex-col gap-2 ${isUser ? 'items-end' : 'items-start'}`}
              >
                <div className="flex items-center gap-2 font-mono text-[11px] tabular-nums text-slate-500">
                  <span className={isUser ? 'text-slate-300' : 'text-cyan-400'}>
                    {isUser ? 'K' : msg.source === 'cron-briefing' ? 'ZEN · CRON BRIEFING' : 'ZEN'}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>{formatTime(msg.timestamp)}</span>
                </div>

                <div
                  className={`w-full max-w-[92%] sm:max-w-[85%] rounded-xl border px-4 py-3 text-sm leading-relaxed ${
                    isUser
                      ? 'border-cyan-500/30 bg-[#101C2E] text-slate-100'
                      : 'border-slate-800/90 bg-[#0E1525] text-slate-200'
                  }`}
                >
                  <div className="whitespace-pre-wrap break-words">{msg.content}</div>

                  {msg.tool_logs && msg.tool_logs.length > 0 && (
                    <div className="mt-3 space-y-2 border-t border-slate-800/80 pt-3">
                      <div className="font-mono text-[10px] tracking-wider uppercase text-slate-500">
                        Tool Execution ({msg.tool_logs.length})
                      </div>
                      {msg.tool_logs.map((log) => (
                        <ToolExecutionCard key={log.id} log={log} />
                      ))}
                    </div>
                  )}
                </div>
              </article>
            );
          })}

          {isSending && (
            <div className="flex flex-col items-start gap-2">
              <div className="font-mono text-[11px] text-cyan-400">ZEN · PROCESSING</div>
              <div className="rounded-xl border border-slate-800 bg-[#0E1525] px-4 py-3 font-mono text-xs text-slate-400">
                Thinking…
              </div>
            </div>
          )}

          {/* Quick Starter Triggers */}
          {messages.length <= 1 && !isSending && (
            <div className="mt-2 rounded-xl border border-slate-800/80 bg-[#0C1220] p-4">
              <p className="mb-3 text-xs font-medium text-slate-400">
                Quick commands or say "Zen" hands-free:
              </p>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {STARTER_PROMPTS.map((item) => (
                  <button
                    key={item.label}
                    type="button"
                    onClick={() => void submitText(item.prompt)}
                    className="group flex flex-col items-start rounded-lg border border-slate-800 bg-[#090D16] px-3.5 py-2.5 text-left transition-colors hover:border-cyan-500/40 hover:bg-[#0E1627] focus-visible:outline-2 focus-visible:outline-cyan-400"
                  >
                    <span className="text-xs font-medium text-cyan-300 group-hover:text-cyan-200">
                      {item.label}
                    </span>
                    <span className="mt-0.5 line-clamp-1 text-xs text-slate-400">
                      {item.prompt}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}

          <div ref={scrollEndRef} />
        </div>
      </div>

      {/* Unified Command & Voice Input Dock */}
      <div className="shrink-0 border-t border-slate-800/80 bg-[#0B111E] px-4 py-3 sm:px-6">
        <div className="mx-auto max-w-3xl">
          {/* Unified Voice Status & Controls */}
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onToggleWakeMode}
                className={`flex items-center gap-1.5 rounded-md border px-2.5 py-1 font-medium transition-colors ${
                  voiceState.isAwakeCapturing
                    ? 'border-emerald-400/60 bg-emerald-500/20 text-emerald-200 animate-pulse'
                    : voiceState.isWakeArmed
                      ? 'border-cyan-500/40 bg-cyan-500/15 text-cyan-200'
                      : 'border-slate-800 bg-[#090D16] text-slate-400 hover:text-slate-200'
                }`}
              >
                <Radio className="h-3.5 w-3.5 text-cyan-400" />
                <span>
                  {voiceState.isAwakeCapturing
                    ? 'Capturing (auto-sends after 1.8s pause)...'
                    : voiceState.isWakeArmed
                      ? 'Wake Armed: Say "Zen"'
                      : 'Wake "Zen": OFF'}
                </span>
              </button>

              <button
                type="button"
                onClick={onToggleMute}
                className={`flex items-center gap-1.5 rounded-md border px-2.5 py-1 transition-colors ${
                  isVoiceMuted
                    ? 'border-rose-500/30 bg-rose-500/10 text-rose-300'
                    : 'border-slate-800 bg-[#090D16] text-slate-300 hover:text-white'
                }`}
              >
                {isVoiceMuted ? (
                  <VolumeX className="h-3.5 w-3.5" />
                ) : (
                  <Volume2 className="h-3.5 w-3.5 text-emerald-400" />
                )}
                <span>{isVoiceMuted ? 'Voice Muted' : voiceState.isSpeaking ? 'ZEN Speaking…' : 'Voice On'}</span>
              </button>
            </div>

            <span className="font-mono text-[11px] text-slate-500">Hotkey: Alt + Z</span>
          </div>

          <form onSubmit={handleFormSubmit} className="flex items-end gap-2">
            <button
              type="button"
              onClick={onTriggerListen}
              title="Speak now (Alt + Z)"
              aria-label="Speak now"
              className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border transition-colors focus-visible:outline-2 focus-visible:outline-cyan-400 ${
                voiceState.isAwakeCapturing
                  ? 'border-emerald-400 bg-emerald-500/20 text-emerald-200 animate-pulse'
                  : 'border-slate-700/90 bg-[#090D16] text-slate-300 hover:border-cyan-500/50 hover:text-cyan-300'
              }`}
            >
              <Mic className="h-4 w-4" aria-hidden="true" />
            </button>

            <textarea
              rows={1}
              value={displayedValue}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={handleKeyDown}
              placeholder={
                voiceState.isAwakeCapturing
                  ? 'Listening… pause 1.8s when finished'
                  : 'Say "Zen…" or type a command (Alt+Z to speak)'
              }
              aria-label="Command input"
              className="min-h-11 max-h-32 flex-1 resize-none rounded-lg border border-slate-700/90 bg-[#090D16] px-3.5 py-2.5 text-sm text-slate-100 placeholder:text-slate-500 focus:border-cyan-400 focus:outline-none focus:ring-1 focus:ring-cyan-400/50"
            />

            <button
              type="submit"
              disabled={!displayedValue.trim() || isSending}
              aria-label="Send command"
              className="flex h-11 shrink-0 items-center justify-center gap-2 rounded-lg bg-cyan-400 px-4 text-xs font-semibold text-slate-950 transition-colors hover:bg-cyan-300 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-400 disabled:cursor-not-allowed disabled:opacity-45 whitespace-nowrap"
            >
              <Send className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="hidden sm:inline">Send</span>
            </button>
          </form>
        </div>
      </div>
    </section>
  );
}
