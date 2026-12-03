import { useEffect, useMemo, useState } from 'react';

interface WordRevealTextProps {
  text: string;
  speedMs?: number;
  className?: string;
}

export function WordRevealText({
  text,
  speedMs = 45,
  className = '',
}: WordRevealTextProps) {
  const words = useMemo(() => {
    const trimmed = text.trim();
    if (!trimmed) return [];
    return trimmed.split(/\s+/);
  }, [text]);

  const [visibleCount, setVisibleCount] = useState(0);

  useEffect(() => {
    setVisibleCount(0);
    if (words.length === 0) return;

    const intervalMs = Math.max(15, Math.min(200, speedMs));
    let current = 0;

    const timer = window.setInterval(() => {
      current += 1;
      setVisibleCount(current);
      if (current >= words.length) {
        window.clearInterval(timer);
      }
    }, intervalMs);

    return () => window.clearInterval(timer);
  }, [words, speedMs]);

  if (words.length === 0) return null;

  const isRevealing = visibleCount < words.length;
  const shown = words.slice(0, visibleCount).join(' ');

  return (
    <p className={className}>
      <span>{shown}</span>
      {isRevealing && (
        <span
          aria-hidden="true"
          className="zen-cursor ml-1 inline-block h-3.5 w-[2px] translate-y-[2px] bg-zinc-300"
        />
      )}
    </p>
  );
}
