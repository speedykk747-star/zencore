import { Phone, PhoneOff } from 'lucide-react';
import { ZenVisualizer } from './ZenVisualizer';

interface IncomingCallOverlayProps {
  topic: string;
  onAnswer: () => void;
  onDismiss: () => void;
}

export function IncomingCallOverlay({
  topic,
  onAnswer,
  onDismiss,
}: IncomingCallOverlayProps) {
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Incoming Call from ZEN"
      className="hud-grid-bg fixed inset-0 z-50 flex flex-col items-center justify-between bg-black px-6 py-10 text-zinc-100"
    >
      <div className="font-mono text-[10px] tracking-[0.26em] uppercase text-zinc-400 animate-pulse">
        ZEN // INCOMING PRIORITY CALL
      </div>

      <div className="flex flex-col items-center text-center max-w-lg">
        <ZenVisualizer
          isWakeArmed={true}
          isAwakeCapturing={false}
          isSpeaking={false}
          isThinking={false}
          clapLevel={0.28}
        />

        <div className="mt-8 space-y-2">
          <h2 className="font-mono text-xs tracking-[0.22em] uppercase text-zinc-400">
            INCOMING CALL FROM ZEN
          </h2>
          <p className="font-display text-xl sm:text-2xl font-semibold tracking-tight text-white">
            {topic || 'Scheduled Briefing'}
          </p>
          <p className="text-xs text-zinc-500">
            Tap Answer to hear the briefing and open two-way voice.
          </p>
        </div>
      </div>

      <div className="flex items-center gap-4">
        <button
          type="button"
          onClick={onAnswer}
          className="inline-flex h-12 items-center gap-2.5 bg-zinc-100 px-8 font-mono text-xs font-semibold tracking-[0.2em] uppercase text-black transition-colors hover:bg-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-zinc-300"
        >
          <Phone className="h-4 w-4" aria-hidden="true" />
          <span>ANSWER</span>
        </button>

        <button
          type="button"
          onClick={onDismiss}
          className="inline-flex h-12 items-center gap-2 border border-zinc-700 bg-zinc-950 px-6 font-mono text-xs font-semibold tracking-[0.2em] uppercase text-zinc-300 transition-colors hover:border-zinc-400 hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-zinc-300"
        >
          <PhoneOff className="h-4 w-4" aria-hidden="true" />
          <span>DISMISS</span>
        </button>
      </div>
    </div>
  );
}
