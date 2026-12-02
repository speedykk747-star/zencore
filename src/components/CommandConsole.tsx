import { FormEvent, KeyboardEvent, useEffect, useRef, useState } from 'react';
import { Mic, MicOff, Send, Terminal } from 'lucide-react';
import type { ChatMessage } from '../types/jarvis';
import { ToolExecutionCard } from './ToolExecutionCard';

interface SpeechRecognitionAlternativeLike {
  transcript: string;
}

interface SpeechRecognitionResultLike {
  isFinal: boolean;
  length: number;
  [index: number]: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionEventLike {
  resultIndex: number;
  results: {
    length: number;
    [index: number]: SpeechRecognitionResultLike;
  };
}

interface SpeechRecognitionErrorEventLike {
  error: string;
}

interface SpeechRecognitionLike {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: SpeechRecognitionErrorEventLike) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

declare global {
  interface Window {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  }
}

interface CommandConsoleProps {
  messages: ChatMessage[];
  isSending: boolean;
  onSendMessage: (text: string) => Promise<void>;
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
}: CommandConsoleProps) {
  const [input, setInput] = useState('');
  const [isListening, setIsListening] = useState(false);
  const [voiceNotice, setVoiceNotice] = useState<string | null>(null);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const scrollEndRef = useRef<HTMLDivElement | null>(null);

  const speechSupported =
    typeof window !== 'undefined' &&
    Boolean(window.SpeechRecognition || window.webkitSpeechRecognition);

  useEffect(() => {
    scrollEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, isSending]);

  useEffect(() => {
    return () => {
      if (recognitionRef.current) {
        try {
          recognitionRef.current.stop();
        } catch {
          // ignore cleanup stop errors
        }
      }
    };
  }, []);

  function toggleVoiceInput() {
    setVoiceNotice(null);

    if (!speechSupported) {
      setVoiceNotice(
        'Web Speech API is not supported in this browser. Type your command directly below.',
      );
      return;
    }

    if (isListening && recognitionRef.current) {
      recognitionRef.current.stop();
      setIsListening(false);
      return;
    }

    const Ctor = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!Ctor) return;

    try {
      const recognition = new Ctor();
      recognition.continuous = false;
      recognition.interimResults = true;
      recognition.lang = 'en-US';

      const baseText = input.trim();

      recognition.onresult = (event) => {
        let transcript = '';
        for (let i = event.resultIndex; i < event.results.length; i += 1) {
          transcript += event.results[i][0].transcript;
        }
        const combined = baseText ? `${baseText} ${transcript.trim()}` : transcript.trim();
        setInput(combined);
      };

      recognition.onerror = (event) => {
        setIsListening(false);
        if (event.error === 'not-allowed' || event.error === 'service-not-allowed') {
          setVoiceNotice('Microphone permission was denied. You can continue using text input.');
        } else if (event.error !== 'no-speech' && event.error !== 'aborted') {
          setVoiceNotice(`Voice capture unavailable (${event.error}). Falling back to text input.`);
        }
      };

      recognition.onend = () => {
        setIsListening(false);
      };

      recognitionRef.current = recognition;
      setIsListening(true);
      recognition.start();
    } catch {
      setIsListening(false);
      setVoiceNotice('Unable to initialize microphone capture. Type your command below.');
    }
  }

  async function submitText(text: string) {
    const trimmed = text.trim();
    if (!trimmed || isSending) return;
    if (isListening && recognitionRef.current) {
      recognitionRef.current.stop();
      setIsListening(false);
    }
    setInput('');
    setVoiceNotice(null);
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
                    {isUser ? 'OPERATOR' : msg.source === 'cron-briefing' ? 'JARVIS · CRON BRIEFING' : 'JARVIS'}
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
              <div className="font-mono text-[11px] text-cyan-400">JARVIS · PROCESSING</div>
              <div className="rounded-xl border border-slate-800 bg-[#0E1525] px-4 py-3 font-mono text-xs text-slate-400">
                Evaluating tool registry and composing response…
              </div>
            </div>
          )}

          {/* Quick Starter Triggers */}
          {messages.length <= 1 && !isSending && (
            <div className="mt-2 rounded-xl border border-slate-800/80 bg-[#0C1220] p-4">
              <p className="mb-3 text-xs font-medium text-slate-400">
                Test the stubbed function-calling loop with a command:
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

      {/* Command Input Dock */}
      <div className="shrink-0 border-t border-slate-800/80 bg-[#0B111E] px-4 py-3 sm:px-6">
        <div className="mx-auto max-w-3xl">
          {voiceNotice && (
            <div className="mb-2 rounded-md border border-amber-500/30 bg-amber-500/10 px-3 py-1.5 text-xs text-amber-200">
              {voiceNotice}
            </div>
          )}

          {isListening && (
            <div className="mb-2 flex items-center justify-between rounded-md border border-cyan-500/35 bg-cyan-500/10 px-3 py-1.5 font-mono text-xs text-cyan-200">
              <span>Listening via browser Web Speech API… speak your command</span>
              <button
                type="button"
                onClick={toggleVoiceInput}
                className="text-cyan-300 underline hover:text-white"
              >
                Stop
              </button>
            </div>
          )}

          <form onSubmit={handleFormSubmit} className="flex items-end gap-2">
            <button
              type="button"
              onClick={toggleVoiceInput}
              title={
                speechSupported
                  ? isListening
                    ? 'Stop voice input'
                    : 'Start voice input (Web Speech API)'
                  : 'Voice input unavailable in this browser'
              }
              aria-label={isListening ? 'Stop voice input' : 'Start voice input'}
              className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border transition-colors focus-visible:outline-2 focus-visible:outline-cyan-400 ${
                isListening
                  ? 'border-cyan-400 bg-cyan-500/20 text-cyan-200'
                  : speechSupported
                    ? 'border-slate-700/90 bg-[#090D16] text-slate-300 hover:border-cyan-500/50 hover:text-cyan-300'
                    : 'border-slate-800 bg-[#090D16] text-slate-600 hover:text-slate-400'
              }`}
            >
              {isListening ? (
                <MicOff className="h-4 w-4" aria-hidden="true" />
              ) : (
                <Mic className="h-4 w-4" aria-hidden="true" />
              )}
            </button>

            <textarea
              rows={1}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={handleKeyDown}
              placeholder='Issue command (e.g. "Create a high priority task..." or "Remember that...")'
              aria-label="Command input"
              className="min-h-11 max-h-32 flex-1 resize-none rounded-lg border border-slate-700/90 bg-[#090D16] px-3.5 py-2.5 text-sm text-slate-100 placeholder:text-slate-500 focus:border-cyan-400 focus:outline-none focus:ring-1 focus:ring-cyan-400/50"
            />

            <button
              type="submit"
              disabled={!input.trim() || isSending}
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
