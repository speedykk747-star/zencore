import { useCallback, useEffect, useRef, useState } from 'react';
import { Phone, PhoneOff } from 'lucide-react';
import { fetchGuestCallRoom, sendGuestCallTurn, type GuestCallRoomMeta } from '../services/apiClient';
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

  const recognitionRef = useRef<any>(null);
  const silenceTimerRef = useRef<number | null>(null);
  const committedRef = useRef('');
  const latestTextRef = useRef('');
  const phaseRef = useRef<CallPhase>(phase);
  phaseRef.current = phase;
  const isSpeakingRef = useRef(isSpeaking);
  isSpeakingRef.current = isSpeaking;
  const isThinkingRef = useRef(isThinking);
  isThinkingRef.current = isThinking;

  useEffect(() => {
    let cancelled = false;
    fetchGuestCallRoom(roomId)
      .then((meta) => {
        if (cancelled) return;
        setRoomMeta(meta);
        setPhase(meta.status === 'active' ? 'ready' : 'ended');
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
    if (silenceTimerRef.current) {
      window.clearTimeout(silenceTimerRef.current);
      silenceTimerRef.current = null;
    }
    try {
      recognitionRef.current?.abort();
    } catch {
      // Ignore
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    setIsListening(false);
    setIsSpeaking(false);
  }, []);

  useEffect(() => {
    return () => {
      stopAudioAndMic();
    };
  }, [stopAudioAndMic]);

  const startRecognitionLoop = useCallback(() => {
    if (phaseRef.current !== 'active' || isSpeakingRef.current || isThinkingRef.current) return;
    if (typeof window === 'undefined') return;
    const SpeechRec =
      (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!SpeechRec) return;

    if (!recognitionRef.current) {
      const rec = new SpeechRec();
      rec.continuous = true;
      rec.interimResults = true;
      rec.lang = 'en-US';

      rec.onresult = (event: any) => {
        if (phaseRef.current !== 'active' || isSpeakingRef.current || isThinkingRef.current) return;

        let finalChunk = '';
        let interimChunk = '';
        for (let i = event.resultIndex; i < event.results.length; i++) {
          const transcript = String(event.results[i][0]?.transcript || '');
          if (event.results[i].isFinal) {
            finalChunk += transcript + ' ';
          } else {
            interimChunk += transcript;
          }
        }

        if (finalChunk) {
          committedRef.current = [committedRef.current, finalChunk.trim()]
            .filter(Boolean)
            .join(' ')
            .trim();
        }

        const full = [committedRef.current, interimChunk.trim()]
          .filter(Boolean)
          .join(' ')
          .trim();

        latestTextRef.current = full;
        setLiveGuestText(full);

        if (silenceTimerRef.current) window.clearTimeout(silenceTimerRef.current);
        silenceTimerRef.current = window.setTimeout(() => {
          const utterance = (committedRef.current || latestTextRef.current).trim();
          committedRef.current = '';
          latestTextRef.current = '';
          setLiveGuestText('');
          try {
            rec.abort();
          } catch {
            // Ignore
          }
          setIsListening(false);

          if (utterance && phaseRef.current === 'active') {
            void submitGuestTurn(utterance);
          } else if (phaseRef.current === 'active') {
            startRecognitionLoop();
          }
        }, 1800);
      };

      rec.onend = () => {
        if (phaseRef.current === 'active' && !isSpeakingRef.current && !isThinkingRef.current) {
          window.setTimeout(() => {
            if (phaseRef.current === 'active' && !isSpeakingRef.current && !isThinkingRef.current) {
              try {
                rec.start();
                setIsListening(true);
              } catch {
                // Ignore
              }
            }
          }, 100);
        } else {
          setIsListening(false);
        }
      };

      rec.onerror = () => {
        setIsListening(false);
      };

      recognitionRef.current = rec;
    }

    committedRef.current = '';
    latestTextRef.current = '';
    setLiveGuestText('');
    try {
      recognitionRef.current.start();
      setIsListening(true);
    } catch {
      // Ignore if already started
    }
  }, []);

  const speakLine = useCallback(
    (text: string, endAfterSpeak = false) => {
      const clean = text.replace(/[*#_`~]/g, '').trim();
      setZenLine(clean);

      if (typeof window === 'undefined' || !('speechSynthesis' in window) || !clean) {
        if (endAfterSpeak) {
          setPhase('ended');
        } else {
          startRecognitionLoop();
        }
        return;
      }

      window.speechSynthesis.cancel();
      const utterance = new SpeechSynthesisUtterance(clean);
      const voices = window.speechSynthesis.getVoices();
      const preferred =
        voices.find((v) => /Ryan.*Natural|Guy.*Natural|Prabhat.*Natural/i.test(v.name)) ||
        voices.find((v) => /Google UK English Male/i.test(v.name)) ||
        voices.find((v) => v.lang.startsWith('en'));
      if (preferred) utterance.voice = preferred;
      utterance.rate = 1.03;
      utterance.pitch = 0.92;

      utterance.onstart = () => {
        setIsSpeaking(true);
        try {
          recognitionRef.current?.abort();
        } catch {
          // Ignore
        }
        setIsListening(false);
      };

      utterance.onend = utterance.onerror = () => {
        setIsSpeaking(false);
        if (endAfterSpeak || phaseRef.current === 'ended') {
          setPhase('ended');
        } else if (phaseRef.current === 'active') {
          startRecognitionLoop();
        }
      };

      window.speechSynthesis.speak(utterance);
    },
    [startRecognitionLoop],
  );

  async function submitGuestTurn(message: string) {
    if (phaseRef.current !== 'active' || isThinkingRef.current) return;
    setIsThinking(true);
    try {
      const res = await sendGuestCallTurn(roomId, { message });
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
  }

  function handleAnswerCall() {
    if (!roomMeta) return;
    setPhase('active');
    phaseRef.current = 'active';
    speakLine(roomMeta.initialGreeting, false);
  }

  async function handleEndCall() {
    setPhase('ended');
    phaseRef.current = 'ended';
    stopAudioAndMic();
    await sendGuestCallTurn(roomId, { endCall: true }).catch(() => {});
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

        <div className="mt-6 w-full max-w-xl min-h-[4rem] flex flex-col items-center justify-center gap-2">
          {phase === 'loading' && (
            <p className="font-mono text-xs tracking-widest uppercase text-zinc-500 animate-pulse">
              ESTABLISHING LINK…
            </p>
          )}

          {phase === 'ready' && roomMeta && (
            <div className="space-y-1">
              <p className="font-mono text-xs tracking-widest uppercase text-zinc-300">
                VOICE LINK FOR {roomMeta.recipientName}
              </p>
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
                <p className="mt-2 font-mono text-xs text-zinc-400">
                  {liveGuestText || 'Listening…'}
                  <span className="zen-cursor ml-0.5 inline-block h-3.5 w-[2px] translate-y-[2px] bg-zinc-200" />
                </p>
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
      <footer className="flex items-center justify-center px-4 pt-2 pb-8">
        {phase === 'ready' && (
          <button
            type="button"
            onClick={handleAnswerCall}
            className="inline-flex h-12 items-center gap-2.5 bg-zinc-100 px-8 font-mono text-xs font-semibold tracking-[0.2em] uppercase text-black transition-colors hover:bg-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-zinc-300"
          >
            <Phone className="h-4 w-4" aria-hidden="true" />
            <span>ANSWER CALL</span>
          </button>
        )}

        {phase === 'active' && (
          <button
            type="button"
            onClick={() => void handleEndCall()}
            className="inline-flex h-11 items-center gap-2.5 border border-zinc-600 bg-zinc-950 px-7 font-mono text-xs font-semibold tracking-[0.2em] uppercase text-zinc-100 transition-colors hover:border-zinc-300 hover:bg-zinc-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-zinc-300"
          >
            <PhoneOff className="h-4 w-4" aria-hidden="true" />
            <span>END CALL</span>
          </button>
        )}
      </footer>
    </div>
  );
}
