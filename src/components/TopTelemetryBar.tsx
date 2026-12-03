import { Lock, MessageSquare, PanelRight, Play, Radar } from 'lucide-react';
import type { ViewMode } from '../types/zen';

interface TopTelemetryBarProps {
  brainLabel: string;
  activeModelLabel?: string | null;
  lastLatencyMs?: number | null;
  storageLabel: string;
  isUnlocked: boolean;
  isBriefingLoading: boolean;
  clapLevel: number;
  clapCount: number;
  isWakeArmed: boolean;
  viewMode: ViewMode;
  isDrawerOpen: boolean;
  pendingCount: number;
  memoryCount: number;
  onToggleViewMode: () => void;
  onToggleDrawer: () => void;
  onTriggerBriefing: () => void;
  onLock: () => void;
}

const METER_SEGMENTS = 10;

export function TopTelemetryBar({
  brainLabel,
  activeModelLabel,
  lastLatencyMs,
  storageLabel,
  isUnlocked,
  isBriefingLoading,
  clapLevel,
  clapCount,
  isWakeArmed,
  viewMode,
  isDrawerOpen,
  pendingCount,
  memoryCount,
  onToggleViewMode,
  onToggleDrawer,
  onTriggerBriefing,
  onLock,
}: TopTelemetryBarProps) {
  const activeSegments = isWakeArmed ? Math.round(Math.min(1, Math.max(0, clapLevel)) * METER_SEGMENTS) : 0;
  const routerDisplay = activeModelLabel || brainLabel;

  return (
    <header className="relative z-20 shrink-0 px-4 pt-3 pb-2 sm:px-6">
      <div className="flex items-start justify-between gap-4">
        {/* TOP-LEFT: Brand + Live Double-Clap Detector Meter (No pills) */}
        <div className="flex flex-col gap-1.5">
          <div className="flex items-center gap-2.5">
            <span className="font-display text-sm font-semibold tracking-[0.22em] text-zinc-100 uppercase">
              ZEN
            </span>
            <span className="text-zinc-700 font-mono text-xs">//</span>
            <span className="font-mono text-[10px] tracking-[0.18em] text-zinc-500 uppercase">
              CORE
            </span>
          </div>

          {isUnlocked && (
            <div
              aria-label="Double-clap detector meter"
              className="flex items-center gap-2.5 font-mono text-[10px] tracking-wider text-zinc-500"
            >
              <span className="uppercase text-zinc-500">CLAP</span>

              {/* Hairline 10-segment level meter */}
              <div className="flex items-center gap-[2px]" aria-hidden="true">
                {Array.from({ length: METER_SEGMENTS }).map((_, idx) => {
                  const lit = idx < activeSegments;
                  return (
                    <span
                      key={idx}
                      className={`h-2.5 w-[3px] transition-colors duration-75 ${
                        lit ? 'bg-zinc-200' : 'bg-zinc-800'
                      }`}
                    />
                  );
                })}
              </div>

              {/* 2-step double-clap progress indicator */}
              <div className="flex items-center gap-1" title={`Clap progress: ${clapCount}/2`}>
                <span
                  className={`h-1.5 w-3 border transition-colors ${
                    clapCount >= 1
                      ? 'border-zinc-200 bg-zinc-200'
                      : 'border-zinc-700 bg-transparent'
                  }`}
                />
                <span
                  className={`h-1.5 w-3 border transition-colors ${
                    clapCount >= 2
                      ? 'border-zinc-100 bg-zinc-100'
                      : 'border-zinc-700 bg-transparent'
                  }`}
                />
                <span className="ml-0.5 tabular-nums text-zinc-400">{clapCount}/2</span>
              </div>
            </div>
          )}
        </div>

        {/* TOP-RIGHT: Minimal Router Telemetry + Hairline Controls (No pills) */}
        <div className="flex flex-col items-end gap-1.5">
          {/* Minimal Telemetry Line */}
          <div
            aria-label="System Telemetry"
            className="hidden sm:flex items-center gap-2.5 font-mono text-[10px] tracking-wider tabular-nums text-zinc-500"
          >
            <span className="truncate max-w-[220px]">
              MDL <strong className="font-medium text-zinc-300">{routerDisplay}</strong>
            </span>
            {typeof lastLatencyMs === 'number' && (
              <>
                <span className="text-zinc-800">/</span>
                <span>
                  LAT <strong className="font-medium text-zinc-300">{lastLatencyMs}ms</strong>
                </span>
              </>
            )}
            <span className="text-zinc-800">/</span>
            <span>
              DB <strong className="font-medium text-zinc-400">{storageLabel}</strong>
            </span>
          </div>

          {/* Hairline Action Strip */}
          {isUnlocked ? (
            <div className="flex items-center gap-1.5 font-mono text-[10px] tracking-wider uppercase">
              <button
                type="button"
                onClick={onToggleViewMode}
                title={viewMode === 'hud' ? 'Switch to Conversation Mode' : 'Switch to Clean HUD Mode'}
                className="inline-flex h-7 items-center gap-1.5 border border-zinc-800 bg-black px-2.5 text-zinc-300 transition-colors hover:border-zinc-500 hover:text-white focus-visible:outline-1 focus-visible:outline-zinc-400"
              >
                {viewMode === 'hud' ? (
                  <>
                    <MessageSquare className="h-3 w-3 text-zinc-400" aria-hidden="true" />
                    <span>CONVERSATION</span>
                  </>
                ) : (
                  <>
                    <Radar className="h-3 w-3 text-zinc-400" aria-hidden="true" />
                    <span>HUD</span>
                  </>
                )}
              </button>

              <button
                type="button"
                onClick={onToggleDrawer}
                aria-expanded={isDrawerOpen}
                title="Open Memories, Tasks & Settings"
                className={`inline-flex h-7 items-center gap-1.5 border px-2.5 transition-colors focus-visible:outline-1 focus-visible:outline-zinc-400 ${
                  isDrawerOpen
                    ? 'border-zinc-400 bg-zinc-900 text-white'
                    : 'border-zinc-800 bg-black text-zinc-300 hover:border-zinc-500 hover:text-white'
                }`}
              >
                <PanelRight className="h-3 w-3 text-zinc-400" aria-hidden="true" />
                <span>PANEL</span>
                <span className="text-zinc-500 tabular-nums">
                  {pendingCount}/{memoryCount}
                </span>
              </button>

              <button
                type="button"
                onClick={onTriggerBriefing}
                disabled={isBriefingLoading}
                title="Trigger status briefing"
                className="hidden md:inline-flex h-7 items-center gap-1.5 border border-zinc-800 bg-black px-2.5 text-zinc-400 transition-colors hover:border-zinc-500 hover:text-white disabled:opacity-40 focus-visible:outline-1 focus-visible:outline-zinc-400"
              >
                <Play className={`h-2.5 w-2.5 ${isBriefingLoading ? 'animate-spin' : ''}`} aria-hidden="true" />
                <span>{isBriefingLoading ? 'SYNC…' : 'BRIEF'}</span>
              </button>

              <button
                type="button"
                onClick={onLock}
                title="Lock session"
                aria-label="Lock session"
                className="inline-flex h-7 items-center gap-1.5 border border-zinc-800 bg-black px-2.5 text-zinc-400 transition-colors hover:border-zinc-500 hover:text-white focus-visible:outline-1 focus-visible:outline-zinc-400"
              >
                <Lock className="h-3 w-3" aria-hidden="true" />
                <span className="hidden sm:inline">LOCK</span>
              </button>
            </div>
          ) : (
            <span className="font-mono text-[10px] tracking-widest text-zinc-500 uppercase">
              AUTH // LOCKED
            </span>
          )}
        </div>
      </div>
    </header>
  );
}
