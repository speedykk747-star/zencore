import { useState } from 'react';
import { AlertTriangle, CheckCircle2, ChevronDown, ChevronRight, Database, FileText, ListPlus, Cpu } from 'lucide-react';
import type { ToolLog } from '../types/zen';

interface ToolExecutionCardProps {
  log: ToolLog;
}

function getToolSummary(log: ToolLog): string {
  if (log.status === 'error') {
    return typeof log.result?.error === 'string' ? log.result.error : 'Execution failed';
  }
  if (log.tool === 'brain_router') {
    const model = String(log.result?.model ?? '');
    const provider = String(log.result?.provider ?? '').toUpperCase();
    return model ? `${provider} · ${model}` : 'routed';
  }
  if (log.tool === 'save_memory') {
    const category = String(log.args?.category ?? 'general');
    return `category: ${category}`;
  }
  if (log.tool === 'create_task') {
    const priority = String(log.args?.priority ?? 'medium').toUpperCase();
    const due = log.args?.due_date ? ` · due ${String(log.args.due_date)}` : '';
    return `${priority} priority${due}`;
  }
  if (log.tool === 'get_briefing') {
    const pending = typeof log.result?.pendingCount === 'number' ? log.result.pendingCount : 0;
    const memories = typeof log.result?.memoryCount === 'number' ? log.result.memoryCount : 0;
    return `${pending} pending · ${memories} memories`;
  }
  return 'completed';
}

function ToolIcon({ name }: { name: string }) {
  if (name === 'brain_router') {
    return <Cpu className="h-3.5 w-3.5 text-zinc-300 shrink-0" aria-hidden="true" />;
  }
  if (name === 'save_memory') {
    return <Database className="h-3.5 w-3.5 text-zinc-300 shrink-0" aria-hidden="true" />;
  }
  if (name === 'create_task') {
    return <ListPlus className="h-3.5 w-3.5 text-zinc-300 shrink-0" aria-hidden="true" />;
  }
  return <FileText className="h-3.5 w-3.5 text-zinc-400 shrink-0" aria-hidden="true" />;
}

export function ToolExecutionCard({ log }: ToolExecutionCardProps) {
  const [expanded, setExpanded] = useState(false);
  const duration = log.durationMs ?? log.duration_ms ?? 0;

  return (
    <div className="border border-zinc-800/90 bg-black/80 overflow-hidden">
      <button
        type="button"
        onClick={() => setExpanded((prev) => !prev)}
        className="flex w-full items-center justify-between gap-3 px-3 py-2 text-left transition-colors hover:bg-zinc-900/60 focus-visible:outline-1 focus-visible:outline-zinc-400"
      >
        <div className="flex min-w-0 items-center gap-2 font-mono text-xs">
          <ToolIcon name={log.tool} />
          <span className="font-medium text-zinc-200 whitespace-nowrap">{log.tool}</span>
          <span className="text-zinc-700" aria-hidden="true">·</span>
          <span className="truncate text-zinc-500">{getToolSummary(log)}</span>
        </div>

        <div className="flex shrink-0 items-center gap-2.5 font-mono text-[11px] tabular-nums">
          <span className="text-zinc-500">{duration}ms</span>
          {log.status === 'ok' ? (
            <span className="inline-flex items-center gap-1 text-zinc-300">
              <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
              OK
            </span>
          ) : (
            <span className="inline-flex items-center gap-1 text-zinc-200">
              <AlertTriangle className="h-3 w-3" aria-hidden="true" />
              ERR
            </span>
          )}
          {expanded ? (
            <ChevronDown className="h-3.5 w-3.5 text-zinc-500" aria-hidden="true" />
          ) : (
            <ChevronRight className="h-3.5 w-3.5 text-zinc-500" aria-hidden="true" />
          )}
        </div>
      </button>

      {expanded && (
        <div className="border-t border-zinc-800/80 bg-zinc-950 px-3 py-2.5 font-mono text-[11px] leading-relaxed text-zinc-400">
          <div className="mb-2">
            <div className="mb-1 text-[10px] uppercase tracking-wider text-zinc-500">Arguments</div>
            <pre className="overflow-x-auto whitespace-pre-wrap break-words text-zinc-300">
              {JSON.stringify(log.args, null, 2)}
            </pre>
          </div>
          <div>
            <div className="mb-1 text-[10px] uppercase tracking-wider text-zinc-500">Output</div>
            <pre className="overflow-x-auto whitespace-pre-wrap break-words text-zinc-300">
              {JSON.stringify(log.result, null, 2)}
            </pre>
          </div>
        </div>
      )}
    </div>
  );
}
