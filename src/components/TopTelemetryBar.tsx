import { Lock, Play, ShieldCheck, ShieldOff } from 'lucide-react';

interface TopTelemetryBarProps {
  brainLabel: string;
  storageLabel: string;
  isUnlocked: boolean;
  isBriefingLoading: boolean;
  onTriggerBriefing: () => void;
  onLock: () => void;
}

export function TopTelemetryBar({
  brainLabel,
  storageLabel,
  isUnlocked,
  isBriefingLoading,
  onTriggerBriefing,
  onLock,
}: TopTelemetryBarProps) {
  return (
    <header className="shrink-0 border-b border-slate-800/80 bg-[#0B111E]/95 backdrop-blur-sm">
      <div className="mx-auto flex h-14 max-w-[1600px] items-center justify-between gap-4 px-4 sm:px-6">
        {/* Brand Wordmark */}
        <div className="flex items-center gap-2.5 shrink-0">
          <svg
            width="22"
            height="22"
            viewBox="0 0 24 24"
            fill="none"
            aria-hidden="true"
            className="text-cyan-400 shrink-0"
          >
            <circle cx="12" cy="12" r="9.5" stroke="currentColor" strokeWidth="1.4" strokeOpacity="0.4" />
            <circle cx="12" cy="12" r="5" stroke="currentColor" strokeWidth="1.6" />
            <circle cx="12" cy="12" r="1.5" fill="currentColor" />
            <path d="M12 2V5M12 19V22M2 12H5M19 12H22" stroke="currentColor" strokeWidth="1.4" />
          </svg>
          <span className="font-display text-base font-semibold tracking-tight text-slate-100 whitespace-nowrap">
            JARVIS Core
          </span>
        </div>

        {/* Monospace Telemetry Readout */}
        <div
          aria-label="System Telemetry"
          className="hidden md:flex items-center gap-4 font-mono text-[11px] tracking-wider tabular-nums text-slate-400"
        >
          <div className="flex items-center gap-1.5 whitespace-nowrap">
            <span className="text-slate-500">BRAIN:</span>
            <span className="font-medium text-cyan-300">{brainLabel}</span>
          </div>
          <span className="text-slate-700" aria-hidden="true">/</span>
          <div className="flex items-center gap-1.5 whitespace-nowrap">
            <span className="text-slate-500">STORAGE:</span>
            <span className="font-medium text-slate-200">{storageLabel}</span>
          </div>
          <span className="text-slate-700" aria-hidden="true">/</span>
          <div className="flex items-center gap-1.5 whitespace-nowrap">
            <span className="text-slate-500">AUTH:</span>
            {isUnlocked ? (
              <span className="inline-flex items-center gap-1 font-medium text-emerald-400">
                <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                UNLOCKED
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 font-medium text-amber-400">
                <ShieldOff className="h-3.5 w-3.5" aria-hidden="true" />
                LOCKED
              </span>
            )}
          </div>
        </div>

        {/* Actions */}
        <div className="flex items-center gap-2.5 shrink-0">
          {isUnlocked ? (
            <>
              <button
                type="button"
                onClick={onTriggerBriefing}
                disabled={isBriefingLoading}
                className="inline-flex h-9 items-center gap-2 rounded-md border border-cyan-500/40 bg-cyan-500/12 px-3.5 text-xs font-medium text-cyan-200 transition-colors hover:bg-cyan-500/20 hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-400 disabled:cursor-not-allowed disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                <Play
                  className={`h-3.5 w-3.5 ${isBriefingLoading ? 'animate-spin' : ''}`}
                  aria-hidden="true"
                />
                <span>{isBriefingLoading ? 'Running…' : 'Trigger Briefing'}</span>
              </button>
              <button
                type="button"
                onClick={onLock}
                title="Lock session"
                aria-label="Lock session"
                className="inline-flex h-9 items-center gap-1.5 rounded-md border border-slate-700/80 bg-slate-900/80 px-3 text-xs font-medium text-slate-300 transition-colors hover:border-slate-600 hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-400 whitespace-nowrap shrink-0"
              >
                <Lock className="h-3.5 w-3.5" aria-hidden="true" />
                <span className="hidden sm:inline">Lock</span>
              </button>
            </>
          ) : (
            <span className="font-mono text-[11px] tracking-wider text-amber-400 md:hidden whitespace-nowrap">
              AUTH: LOCKED
            </span>
          )}
        </div>
      </div>

      {/* Compact mobile telemetry strip */}
      <div className="flex md:hidden items-center justify-between gap-2 border-t border-slate-800/60 bg-[#090D16]/80 px-4 py-1.5 font-mono text-[10px] tracking-wider text-slate-400 overflow-x-auto">
        <span className="whitespace-nowrap">
          BRAIN: <strong className="text-cyan-300 font-medium">{brainLabel}</strong>
        </span>
        <span className="text-slate-700" aria-hidden="true">/</span>
        <span className="whitespace-nowrap">
          STORAGE: <strong className="text-slate-200 font-medium">{storageLabel}</strong>
        </span>
        <span className="text-slate-700" aria-hidden="true">/</span>
        <span className="whitespace-nowrap">
          AUTH:{' '}
          <strong className={isUnlocked ? 'text-emerald-400 font-medium' : 'text-amber-400 font-medium'}>
            {isUnlocked ? 'UNLOCKED' : 'LOCKED'}
          </strong>
        </span>
      </div>
    </header>
  );
}
