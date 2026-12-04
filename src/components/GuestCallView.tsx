import { FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import { Mic, MicOff, Phone, PhoneOff, Send } from 'lucide-react';
import {
  fetchGuestCallRoom,
  markGuestCallAnswered,
  sendGuestCallTurn,
  type GuestCallRoomMeta,
} from '../services/apiClient';
import {
  cancelZenSpeech,
  hydrateZenVoices,
  resolveConsistentMaleVoice,
  speakWithZenVoice,
} from '../services/voiceEngine';
import { WordRevealText } from './WordRevealText';
import { ZenVisualizer } from './ZenVisualizer';

interface GuestCallViewProps {
  roomId: string;
}

type CallPhase = 'loading' | 'ready' | 'active' | 'ended' | 'error';

export function GuestCallView({ roomId }: GuestCallViewProps) {
  const [phase, setPhase] = useState<CallPhase>('loading');
  const [roomMeta, setRoomMeta] = useState<GuestCallRoomMeta | null>(null);
  const [errorText, setErrorText] = useState<string | null>(null);

  const [isSpeaking, setIsSpeaking] = useState(false);
  const [isListening, setIsListening] = useState(false);
  const [isThinking, setIsThinking] = useState(false);
  const [zenLine, setZenLine] = useState('');
  const [liveGuestText, setLiveGuestText] = useState('');
  const [textInput, setTextInput] = useState('');
  const [speechSupported, setSpeechSupported] = useState(true);

  const recognitionRef = useRef<any>(null);
  const finalizedThisTurnRef = useRef(false);
  const phaseRef = useRef<CallPhase>(phase);
  phaseRef.current = phase;
  const isSpeakingRef = useRef(isSpeaking);
  isSpeakingRef.current = isSpeaking;
  const isThinkingRef = useRef(isThinking);
  isThinkingRef.current = isThinking;

  // Hydrate ZEN voices immediately on page load
  useEffect(() => {
    const cleanup = hydrateZenVoices();
    void resolveConsistentMaleVoice();
    const SpeechRec =
      typeof window !== 'undefined' &&
      ((window as any).SpeechRecognition || (window as any).webkitSpeechRecognition);
    setSpeechSupported(Boolean(SpeechRec));
    return cleanup;
  }, []);

  useEffect(() => {
    let cancelled = false;
    fetchGuestCallRoom(roomId)
      .then((meta) => {
        if (cancelled) return;
        setRoomMeta(meta);
        const normStatus = (meta.status || 'ringing').toLowerCase();
        const isTerminalStatus =
          normStatus === 'ended' || normStatus === 'completed' || normStatus === 'expired';
        const isExpiredTimestamp = Boolean(
          meta.expires_at &&
            !Number.isNaN(Date.parse(meta.expires_at)) &&
            Date.parse(meta.expires_at) < Date.now(),
        );

        if (isTerminalStatus || isExpiredTimestamp) {
          setPhase('ended');
        } else if (normStatus === 'active' || normStatus === 'replied') {
          const lastAssistant = [...meta.messages]
            .reverse()
            .find((m) => m.role === 'assistant');
          setZenLine(lastAssistant?.content || meta.initialGreeting);
          setPhase('active');
        } else {
          setPhase('ready');
        }
      })
      .catch((err) => {
        if (cancelled) return;
        setErrorText(err instanceof Error ? err.message : 'Call room unavailable.');
        setPhase('error');
      });

    return () => {
      cancelled = true;
    };
  }, [roomId]);

  const stopAudioAndMic = useCallback(() => {
    try {
      recognitionRef.current?.abort();
    } catch {
      // Ignore
    }
    cancelZenSpeech();
    setIsListening(false);
    setIsSpeaking(false);
  }, []);

  useEffect(() => {
    return () => {
      stopAudioAndMic();
    };
  }, [stopAudioAndMic]);

  const submitGuestTurnRef = useRef<(message: string) => Promise<void>>(async () => {});

  const startListening = useCallback(() => {
    if (phaseRef.current !== 'active' || isSpeakingRef.current || isThinkingRef.current) return;
    if (typeof window === 'undefined') return;
    const SpeechRec =
      (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!SpeechRec) {
      setSpeechSupported(false);
      return;
    }

    // Abort any stale session before starting a fresh single-utterance turn
    try {
      recognitionRef.current?.abort();
    } catch {
      // Ignore
    }

    const rec = new SpeechRec();
    rec.continuous = false;
    rec.interimResults = true;
    rec.lang = navigator.language || 'en-US';
    finalizedThisTurnRef.current = false;

    rec.onresult = (event: any) => {
      if (phaseRef.current !== 'active' || isSpeakingRef.current || isThinkingRef.current) return;

      let finalTranscript = '';
      let interimTranscript = '';
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const transcript = String(event.results[i][0]?.transcript || '');
        if (event.results[i].isFinal) {
          finalTranscript += transcript + ' ';
        } else {
          interimTranscript += transcript;
        }
      }

      const display = (finalTranscript || interimTranscript).trim();
      setLiveGuestText(display);

      if (finalTranscript.trim() && !finalizedThisTurnRef.current) {
        finalizedThisTurnRef.current = true;
        try {
          rec.stop();
        } catch {
          // Ignore
        }
        setIsListening(false);
        setLiveGuestText('');
        void submitGuestTurnRef.current(finalTranscript.trim());
      }
    };

    rec.onend = () => {
      setIsListening(false);
    };

    rec.onerror = () => {
      setIsListening(false);
    };

    recognitionRef.current = rec;
    setLiveGuestText('');
    try {
      rec.start();
      setIsListening(true);
    } catch {
      setIsListening(false);
    }
  }, []);

  const stopListening = useCallback(() => {
    try {
      recognitionRef.current?.stop();
    } catch {
      try {
        recognitionRef.current?.abort();
      } catch {
        // Ignore
      }
    }
    setIsListening(false);
  }, []);

  const speakLine = useCallback(
    (text: string, endAfterSpeak = false) => {
      const clean = text.replace(/[*#_`~]/g, '').trim();
      setZenLine(clean);

      speakWithZenVoice(clean, {
        onStart: () => {
          setIsSpeaking(true);
          try {
            recognitionRef.current?.abort();
          } catch {
            // Ignore
          }
          setIsListening(false);
        },
        onEnd: () => {
          setIsSpeaking(false);
          if (endAfterSpeak || phaseRef.current === 'ended') {
            setPhase('ended');
          } else if (phaseRef.current === 'active') {
            window.setTimeout(() => {
              if (phaseRef.current === 'active' && !isSpeakingRef.current && !isThinkingRef.current) {
                startListening();
              }
            }, 150);
          }
        },
      });
    },
    [startListening],
  );

  const submitGuestTurn = useCallback(
    async (message: string) => {
      const cleanMsg = message.trim();
      if (!cleanMsg || phaseRef.current !== 'active' || isThinkingRef.current) return;
      setIsThinking(true);
      try {
        const res = await sendGuestCallTurn(roomId, { message: cleanMsg });
        setIsThinking(false);
        if (res.ended) {
          speakLine(res.reply, true);
        } else {
          speakLine(res.reply, false);
        }
      } catch (err) {
        setIsThinking(false);
        setErrorText(err instanceof Error ? err.message : 'Connection error.');
        setPhase('error');
        stopAudioAndMic();
      }
    },
    [roomId, speakLine, stopAudioAndMic],
  );

  submitGuestTurnRef.current = submitGuestTurn;

  async function handleAnswerCall() {
    if (!roomMeta) return;

    // Trigger async male voice resolution inside the click gesture for mobile/desktop browsers
    void resolveConsistentMaleVoice();

    // Unlock microphone permission cleanly on user gesture
    if (typeof navigator !== 'undefined' && navigator.mediaDevices?.getUserMedia) {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        stream.getTracks().forEach((t) => t.stop());
      } catch {
        // Guest can still use text fallback if mic permission is denied
      }
    }

    setPhase('active');
    phaseRef.current = 'active';
    void markGuestCallAnswered(roomId).catch(() => {});

    const opening =
      roomMeta.initialGreeting ||
      `Hey ${roomMeta.recipientName}, this is ZEN calling on behalf of K. ${roomMeta.purpose || ''}`.trim();
    speakLine(opening, false);
  }

  async function handleEndCall() {
    setPhase('ended');
    phaseRef.current = 'ended';
    stopAudioAndMic();
    await sendGuestCallTurn(roomId, { endCall: true }).catch(() => {});
  }

  function handleManualMicToggle() {
    if (isSpeaking || isThinking) return;
    if (isListening) {
      stopListening();
    } else {
      startListening();
    }
  }

  function handleTextSubmit(e: FormEvent) {
    e.preventDefault();
    const trimmed = textInput.trim();
    if (!trimmed || isThinking || isSpeaking) return;
    setTextInput('');
    stopListening();
    void submitGuestTurn(trimmed);
  }

  return (
    <div className="hud-grid-bg flex h-dvh flex-col justify-between bg-black text-zinc-100">
      {/* Top-corner minimal readouts */}
      <header className="flex items-center justify-between px-4 pt-4 pb-2 sm:px-6">
        <div className="flex items-center gap-2.5">
          <span className="font-display text-sm font-semibold tracking-[0.22em] text-zinc-100 uppercase">
            ZEN
          </span>
          <span className="text-zinc-700 font-mono text-xs">//</span>
          <span className="font-mono text-[10px] tracking-[0.18em] text-zinc-500 uppercase">
            GUEST CALL
          </span>
        </div>

        <div className="font-mono text-[10px] tracking-[0.2em] uppercase text-zinc-400">
          {phase === 'loading'
            ? 'CONNECTING'
            : phase === 'ready'
              ? 'INCOMING'
              : phase === 'active'
                ? 'LIVE'
                : phase === 'ended'
                  ? 'ENDED'
                  : 'UNAVAILABLE'}
        </div>
      </header>

      {/* Center Stage */}
      <main className="flex flex-1 flex-col items-center justify-center px-4 text-center">
        <ZenVisualizer
          isWakeArmed={phase === 'active'}
          isAwakeCapturing={isListening}
          isSpeaking={isSpeaking}
          isThinking={isThinking}
          clapLevel={isListening ? 0.35 : 0}
        />

        <div className="mt-6 w-full max-w-xl min-h-[4.5rem] flex flex-col items-center justify-center gap-2">
          {phase === 'loading' && (
            <p className="font-mono text-xs tracking-widest uppercase text-zinc-500 animate-pulse">
              ESTABLISHING LINK…
            </p>
          )}

          {phase === 'ready' && roomMeta && (
            <div className="space-y-1.5">
              <p className="font-mono text-xs tracking-widest uppercase text-zinc-300">
                INCOMING CALL FOR {roomMeta.recipientName}
              </p>
              {roomMeta.purpose && (
                <p className="text-xs text-zinc-400">{roomMeta.purpose}</p>
              )}
              <p className="text-xs text-zinc-500">
                Tap Answer Call to enable microphone and audio.
              </p>
            </div>
          )}

          {phase === 'active' && (
            <>
              {isThinking ? (
                <p className="font-mono text-xs tracking-[0.2em] uppercase text-zinc-400 animate-pulse">
                  PROCESSING…
                </p>
              ) : zenLine ? (
                <WordRevealText
                  key={zenLine}
                  text={zenLine}
                  speedMs={40}
                  className="text-sm sm:text-base leading-relaxed text-zinc-200"
                />
              ) : null}

              {isListening && (
                <div className="mt-2 flex flex-col items-center gap-1">
                  <span className="font-mono text-[10px] tracking-[0.24em] uppercase text-zinc-300 animate-pulse">
                    LISTENING…
                  </span>
                  {liveGuestText && (
                    <p className="font-mono text-xs text-zinc-400">
                      {liveGuestText}
                      <span className="zen-cursor ml-0.5 inline-block h-3.5 w-[2px] translate-y-[2px] bg-zinc-200" />
                    </p>
                  )}
                </div>
              )}
            </>
          )}

          {phase === 'ended' && (
            <div className="space-y-1">
              <p className="font-mono text-xs tracking-widest uppercase text-zinc-300">
                CALL ENDED
              </p>
              {zenLine && <p className="text-xs text-zinc-500">{zenLine}</p>}
            </div>
          )}

          {phase === 'error' && (
            <p className="font-mono text-xs tracking-wider text-zinc-400">
              {errorText || 'Call room is unavailable or expired.'}
            </p>
          )}
        </div>
      </main>

      {/* Bottom Controls */}
      <footer className="flex flex-col items-center justify-center gap-3 px-4 pt-2 pb-6">
        {phase === 'ready' && (
          <button
            type="button"
            onClick={() => void handleAnswerCall()}
            className="inline-flex h-12 items-center gap-2.5 bg-zinc-100 px-8 font-mono text-xs font-semibold tracking-[0.2em] uppercase text-black transition-colors hover:bg-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-zinc-300"
          >
            <Phone className="h-4 w-4" aria-hidden="true" />
            <span>ANSWER CALL</span>
          </button>
        )}

        {phase === 'active' && (
          <div className="flex w-full max-w-md flex-col items-center gap-3">
            <div className="flex flex-wrap items-center justify-center gap-2.5">
              {speechSupported && (
                <button
                  type="button"
                  disabled={isSpeaking || isThinking}
                  onClick={handleManualMicToggle}
                  className={`inline-flex h-11 items-center gap-2 border px-5 font-mono text-xs font-semibold tracking-[0.15em] uppercase transition-colors disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-zinc-300 ${
                    isListening
                      ? 'border-zinc-200 bg-zinc-100 text-black'
                      : 'border-zinc-700 bg-zinc-950 text-zinc-200 hover:border-zinc-400 hover:text-white'
                  }`}
                >
                  {isListening ? (
                    <>
                      <MicOff className="h-4 w-4" aria-hidden="true" />
                      <span>STOP MIC</span>
                    </>
                  ) : (
                    <>
                      <Mic className="h-4 w-4" aria-hidden="true" />
                      <span>TAP TO SPEAK</span>
                    </>
                  )}
                </button>
              )}

              <button
                type="button"
                onClick={() => void handleEndCall()}
                className="inline-flex h-11 items-center gap-2 border border-zinc-700 bg-black px-5 font-mono text-xs font-semibold tracking-[0.15em] uppercase text-zinc-300 transition-colors hover:border-zinc-400 hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-zinc-300"
              >
                <PhoneOff className="h-4 w-4" aria-hidden="true" />
                <span>END CALL</span>
              </button>
            </div>

            {/* Compact text fallback for noisy environments or unsupported browsers */}
            <form onSubmit={handleTextSubmit} className="flex w-full items-center gap-2">
              <input
                type="text"
                value={textInput}
                onChange={(e) => setTextInput(e.target.value)}
                disabled={isThinking || isSpeaking}
                placeholder={
                  speechSupported
                    ? 'Or type a reply…'
                    : 'Type your reply (voice input unsupported in this browser)…'
                }
                aria-label="Text reply fallback"
                className="h-9 flex-1 border border-zinc-800 bg-zinc-950 px-3 text-xs text-zinc-100 placeholder:text-zinc-600 focus:border-zinc-500 focus:outline-none disabled:opacity-50"
              />
              <button
                type="submit"
                disabled={!textInput.trim() || isThinking || isSpeaking}
                aria-label="Send reply"
                className="inline-flex h-9 items-center justify-center border border-zinc-800 bg-zinc-950 px-3 text-zinc-300 transition-colors hover:border-zinc-500 hover:text-white disabled:opacity-35"
              >
                <Send className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </form>
          </div>
        )}
      </footer>
    </div>
  );
}
