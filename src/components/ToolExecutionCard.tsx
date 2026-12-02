import { useState } from 'react';
import { CheckCircle2, ChevronDown, ChevronRight, Database, FileText, ListPlus, AlertTriangle } from 'lucide-react';
import type { ToolLog } from '../types/jarvis';

interface ToolExecutionCardProps {
  log: ToolLog;
}

function getToolSummary(log: ToolLog): string {
  if (log.status === 'error') {
    return typeof log.result?.error === 'string' ? log.result.error : 'Execution failed';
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
  if (name === 'save_memory') {
    return <Database className="h-3.5 w-3.5 text-emerald-400 shrink-0" aria-hidden="true" />;
  }
  if (name === 'create_task') {
    return <ListPlus className="h-3.5 w-3.5 text-cyan-400 shrink-0" aria-hidden="true" />;
  }
  return <FileText className="h-3.5 w-3.5 text-sky-400 shrink-0" aria-hidden="true" />;
}

export function ToolExecutionCard({ log }: ToolExecutionCardProps) {
  const [expanded, setExpanded] = useState(false);

  return (
    <div className="rounded-lg border border-slate-800 bg-[#0A101D] overflow-hidden">
      <button
        type="button"
        onClick={() => setExpanded((prev) => !prev)}
        className="flex w-full items-center justify-between gap-3 px-3 py-2 text-left transition-colors hover:bg-slate-800/40 focus-visible:outline-2 focus-visible:outline-cyan-400"
      >
        <div className="flex min-w-0 items-center gap-2 font-mono text-xs">
          <ToolIcon name={log.tool} />
          <span className="font-medium text-slate-100 whitespace-nowrap">{log.tool}</span>
          <span className="text-slate-600" aria-hidden="true">·</span>
          <span className="truncate text-slate-400">{getToolSummary(log)}</span>
        </div>

        <div className="flex shrink-0 items-center gap-2.5 font-mono text-[11px] tabular-nums">
          <span className="text-slate-500">{log.duration_ms}ms</span>
          {log.status === 'ok' ? (
            <span className="inline-flex items-center gap-1 text-emerald-400">
              <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
              OK
            </span>
          ) : (
            <span className="inline-flex items-center gap-1 text-rose-400">
              <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
              ERR
            </span>
          )}
          {expanded ? (
            <ChevronDown className="h-3.5 w-3.5 text-slate-500" aria-hidden="true" />
          ) : (
            <ChevronRight className="h-3.5 w-3.5 text-slate-500" aria-hidden="true" />
          )}
        </div>
      </button>

      {expanded && (
        <div className="border-t border-slate-800/80 bg-[#070B13] px-3 py-2.5 font-mono text-[11px] leading-relaxed text-slate-300">
          <div className="mb-2">
            <div className="mb-1 text-[10px] uppercase tracking-wider text-slate-500">Arguments</div>
            <pre className="overflow-x-auto whitespace-pre-wrap break-words text-cyan-200/90">
              {JSON.stringify(log.args, null, 2)}
            </pre>
          </div>
          <div>
            <div className="mb-1 text-[10px] uppercase tracking-wider text-slate-500">Output</div>
            <pre className="overflow-x-auto whitespace-pre-wrap break-words text-emerald-200/90">
              {JSON.stringify(log.result, null, 2)}
            </pre>
          </div>
        </div>
      )}
    </div>
  );
}
