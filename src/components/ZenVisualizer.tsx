import { useEffect, useState } from 'react';

interface ZenVisualizerProps {
  isWakeArmed: boolean;
  isAwakeCapturing: boolean;
  isSpeaking: boolean;
  isThinking: boolean;
  clapLevel?: number;
  compact?: boolean;
}

const TICK_COUNT = 36;

export function ZenVisualizer({
  isWakeArmed,
  isAwakeCapturing,
  isSpeaking,
  isThinking,
  clapLevel = 0,
  compact = false,
}: ZenVisualizerProps) {
  const [phase, setPhase] = useState(0);

  // Smooth harmonic animation loop for active voice input, thinking, or speech output
  useEffect(() => {
    if (!isAwakeCapturing && !isSpeaking && !isThinking) {
      return;
    }

    let rafId = 0;
    const start = performance.now();

    const tick = (now: number) => {
      setPhase((now - start) * 0.004);
      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [isAwakeCapturing, isSpeaking, isThinking]);

  const statusLabel = isThinking
    ? 'PROCESSING'
    : isSpeaking
      ? 'SPEAKING'
      : isAwakeCapturing
        ? 'LISTENING'
        : isWakeArmed
          ? 'ARMED'
          : 'STANDBY';

  // Compute dynamic ring scale
  const activeEnergy = isAwakeCapturing
    ? Math.max(0.28, clapLevel * 0.9 + Math.abs(Math.sin(phase * 1.4)) * 0.35)
    : isSpeaking
      ? 0.35 + Math.abs(Math.sin(phase * 2.1)) * 0.45
      : isThinking
        ? 0.25 + Math.abs(Math.sin(phase * 1.8)) * 0.2
        : isWakeArmed
          ? Math.max(0.08, clapLevel * 0.6)
          : 0.04;

  const sizeClass = compact
    ? 'h-40 w-40 sm:h-48 sm:w-48'
    : 'h-56 w-56 sm:h-72 sm:w-72 md:h-80 md:w-80';

  const coreScale = 1 + activeEnergy * 0.06;

  return (
    <div className="flex flex-col items-center justify-center select-none">
      <div className={`relative flex items-center justify-center transition-all duration-500 ease-out ${sizeClass}`}>
        {/* Subtle radial ambient wash (pure monochrome) */}
        <div
          className="pointer-events-none absolute inset-6 rounded-full transition-opacity duration-300"
          style={{
            background:
              'radial-gradient(circle, rgba(255,255,255,0.09) 0%, rgba(255,255,255,0.02) 48%, rgba(0,0,0,0) 72%)',
            opacity: isThinking || isSpeaking || isAwakeCapturing ? 1 : isWakeArmed ? 0.55 : 0.25,
            transform: `scale(${coreScale})`,
          }}
        />

        {/* Tactical SVG Visualizer */}
        <svg
          viewBox="0 0 320 320"
          className="h-full w-full overflow-visible"
          aria-label={`ZEN Visualizer — ${statusLabel}`}
        >
          <defs>
            <linearGradient id="zen-z-grad" x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor="#ffffff" />
              <stop offset="50%" stopColor="#d4d4d8" />
              <stop offset="100%" stopColor="#71717a" />
            </linearGradient>
            <linearGradient id="zen-ring-grad" x1="0%" y1="0%" x2="100%" y2="0%">
              <stop offset="0%" stopColor="#ffffff" stopOpacity="0.85" />
              <stop offset="50%" stopColor="#a1a1aa" stopOpacity="0.25" />
              <stop offset="100%" stopColor="#ffffff" stopOpacity="0.85" />
            </linearGradient>
          </defs>

          {/* Outer hairline reticle frame */}
          <circle
            cx="160"
            cy="160"
            r="146"
            fill="none"
            stroke="#27272a"
            strokeWidth="1"
          />

          {/* 4 cardinal crosshair ticks */}
          <g stroke="#52525b" strokeWidth="1.2">
            <line x1="160" y1="6" x2="160" y2="18" />
            <line x1="160" y1="302" x2="160" y2="314" />
            <line x1="6" y1="160" x2="18" y2="160" />
            <line x1="302" y1="160" x2="314" y2="160" />
          </g>

          {/* Rotating outer segmented ring */}
          <g
            className={isThinking ? 'zen-spin-active' : 'zen-spin-slow'}
            style={{ transformOrigin: '160px 160px' }}
          >
            <circle
              cx="160"
              cy="160"
              r="134"
              fill="none"
              stroke={isThinking || isSpeaking || isAwakeCapturing ? '#a1a1aa' : '#3f3f46'}
              strokeWidth={isThinking ? '1.8' : '1.1'}
              strokeDasharray={isThinking ? '28 14 8 14' : '16 10 3 10'}
              className="transition-colors duration-300"
            />
          </g>

          {/* Counter-rotating inner orbital arc */}
          <g
            className="zen-spin-reverse"
            style={{ transformOrigin: '160px 160px' }}
          >
            <circle
              cx="160"
              cy="160"
              r="116"
              fill="none"
              stroke="url(#zen-ring-grad)"
              strokeWidth="1"
              strokeDasharray="64 44 18 44"
              opacity={isThinking || isSpeaking || isAwakeCapturing ? 0.9 : 0.4}
            />
          </g>

          {/* Reactive 36-tick radial equalizer */}
          <g>
            {Array.from({ length: TICK_COUNT }).map((_, i) => {
              const angle = (i / TICK_COUNT) * Math.PI * 2 - Math.PI / 2;
              const wave = isAwakeCapturing
                ? 0.3 + Math.abs(Math.sin(phase * 2.4 + i * 0.55)) * (0.45 + clapLevel * 0.8)
                : isSpeaking
                  ? 0.25 + Math.abs(Math.sin(phase * 3.0 + i * 0.7)) * 0.75
                  : isThinking
                    ? 0.15 + Math.abs(Math.sin(phase * 2.5 - i * 0.4)) * 0.45
                    : isWakeArmed
                      ? 0.1 + clapLevel * 0.55 * Math.abs(Math.cos(i * 0.8))
                      : 0.08;

              const innerR = 92;
              const outerR = innerR + 4 + wave * 16;
              const x1 = 160 + Math.cos(angle) * innerR;
              const y1 = 160 + Math.sin(angle) * innerR;
              const x2 = 160 + Math.cos(angle) * outerR;
              const y2 = 160 + Math.sin(angle) * outerR;

              const isMajor = i % 3 === 0;
              const strokeOpacity =
                isAwakeCapturing || isSpeaking || isThinking
                  ? 0.35 + wave * 0.65
                  : isMajor
                    ? 0.38
                    : 0.16;

              return (
                <line
                  key={i}
                  x1={x1}
                  y1={y1}
                  x2={x2}
                  y2={y2}
                  stroke={isAwakeCapturing || isSpeaking ? '#f4f4f5' : '#a1a1aa'}
                  strokeWidth={isMajor ? '1.6' : '1'}
                  strokeOpacity={strokeOpacity}
                  strokeLinecap="square"
                />
              );
            })}
          </g>

          {/* Inner core ring */}
          <circle
            cx="160"
            cy="160"
            r="82"
            fill="#050505"
            stroke={isAwakeCapturing || isSpeaking ? '#e4e4e7' : isWakeArmed ? '#71717a' : '#27272a'}
            strokeWidth="1.2"
            className="transition-colors duration-300"
          />

          {/* Sharp Stylized "Z" Emblem */}
          <g
            style={{
              transform: `scale(${coreScale})`,
              transformOrigin: '160px 160px',
              transition: 'transform 140ms ease-out',
            }}
          >
            {/* Precision geometric Z */}
            <path
              d="M126 126 H194 L194 137 L142 183 H194 V194 H126 V183 L178 137 H126 Z"
              fill="url(#zen-z-grad)"
            />
            {/* Crisp tactical accent slash */}
            <line
              x1="138"
              y1="199"
              x2="182"
              y2="199"
              stroke="#52525b"
              strokeWidth="1.2"
            />
          </g>
        </svg>
      </div>

      {/* Minimal status readout under emblem */}
      <div className="mt-2 flex items-center gap-2 font-mono text-[10px] tracking-[0.28em] uppercase text-zinc-500">
        <span
          className={`inline-block h-1.5 w-1.5 ${
            isThinking || isSpeaking || isAwakeCapturing
              ? 'bg-zinc-100 animate-pulse'
              : isWakeArmed
                ? 'bg-zinc-400'
                : 'bg-zinc-700'
          }`}
        />
        <span className={isThinking || isSpeaking || isAwakeCapturing ? 'text-zinc-200' : 'text-zinc-500'}>
          {statusLabel}
        </span>
      </div>
    </div>
  );
}
