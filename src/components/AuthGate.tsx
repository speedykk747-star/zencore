import { FormEvent, useState } from 'react';
import { Eye, EyeOff, KeyRound, Lock, ShieldCheck } from 'lucide-react';
import type { AuthStatusResponse } from '../types/jarvis';

interface AuthGateProps {
  authStatus: AuthStatusResponse | null;
  isLoadingStatus: boolean;
  onUnlock: (passcode: string) => Promise<void>;
  onSetupPasscode: (passcode: string) => Promise<void>;
}

export function AuthGate({
  authStatus,
  isLoadingStatus,
  onUnlock,
  onSetupPasscode,
}: AuthGateProps) {
  const [passcode, setPasscode] = useState('');
  const [confirmPasscode, setConfirmPasscode] = useState('');
  const [showPasscode, setShowPasscode] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const isSetupMode = Boolean(authStatus?.requiresSetup);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);

    const trimmed = passcode.trim();
    if (!trimmed) {
      setError('Enter a passcode to continue.');
      return;
    }

    if (isSetupMode) {
      if (trimmed.length < 4) {
        setError('Passcode must be at least 4 characters.');
        return;
      }
      if (trimmed !== confirmPasscode.trim()) {
        setError('Passcodes do not match.');
        return;
      }
    }

    setSubmitting(true);
    try {
      if (isSetupMode) {
        await onSetupPasscode(trimmed);
      } else {
        await onUnlock(trimmed);
      }
      setPasscode('');
      setConfirmPasscode('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main className="hud-grid-bg flex flex-1 items-center justify-center px-4 py-10">
      <div className="w-full max-w-md rounded-xl border border-slate-800 bg-[#0E1422] p-6 sm:p-8 shadow-2xl shadow-black/40">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-cyan-500/30 bg-cyan-500/10 text-cyan-300">
            {isSetupMode ? (
              <KeyRound className="h-5 w-5" aria-hidden="true" />
            ) : (
              <Lock className="h-5 w-5" aria-hidden="true" />
            )}
          </div>
          <div>
            <h1 className="font-display text-xl font-semibold tracking-tight text-slate-100">
              {isSetupMode ? 'Initialize Access Passcode' : 'Operator Access Gate'}
            </h1>
            <p className="text-xs text-slate-400">
              {isSetupMode
                ? 'APP_SECRET is not set yet. Set a session PIN to unlock JARVIS Core.'
                : 'Self-contained passcode authentication validated on the Express backend.'}
            </p>
          </div>
        </div>

        <div className="my-6 h-px bg-slate-800/80" />

        {isLoadingStatus ? (
          <div className="space-y-3 py-4">
            <div className="h-10 w-full animate-pulse rounded-lg bg-slate-800/60" />
            <div className="h-10 w-full animate-pulse rounded-lg bg-slate-800/40" />
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label
                htmlFor="jarvis-passcode"
                className="mb-1.5 block text-xs font-medium text-slate-300"
              >
                {isSetupMode ? 'Create Operator PIN / Passcode' : 'Operator PIN / Passcode'}
              </label>
              <div className="relative">
                <input
                  id="jarvis-passcode"
                  type={showPasscode ? 'text' : 'password'}
                  value={passcode}
                  onChange={(e) => setPasscode(e.target.value)}
                  autoComplete={isSetupMode ? 'new-password' : 'current-password'}
                  autoFocus
                  placeholder={isSetupMode ? 'Minimum 4 characters' : 'Enter APP_SECRET passcode'}
                  className="h-11 w-full rounded-lg border border-slate-700/90 bg-[#090D16] pl-3.5 pr-11 font-mono text-sm tracking-widest text-slate-100 placeholder:tracking-normal placeholder:text-slate-500 focus:border-cyan-400 focus:outline-none focus:ring-1 focus:ring-cyan-400/50"
                />
                <button
                  type="button"
                  onClick={() => setShowPasscode((prev) => !prev)}
                  aria-label={showPasscode ? 'Hide passcode' : 'Show passcode'}
                  className="absolute right-2 top-1/2 -translate-y-1/2 rounded-md p-1.5 text-slate-400 transition-colors hover:text-slate-200 focus-visible:outline-2 focus-visible:outline-cyan-400"
                >
                  {showPasscode ? (
                    <EyeOff className="h-4 w-4" aria-hidden="true" />
                  ) : (
                    <Eye className="h-4 w-4" aria-hidden="true" />
                  )}
                </button>
              </div>
            </div>

            {isSetupMode && (
              <div>
                <label
                  htmlFor="jarvis-passcode-confirm"
                  className="mb-1.5 block text-xs font-medium text-slate-300"
                >
                  Confirm Passcode
                </label>
                <input
                  id="jarvis-passcode-confirm"
                  type={showPasscode ? 'text' : 'password'}
                  value={confirmPasscode}
                  onChange={(e) => setConfirmPasscode(e.target.value)}
                  autoComplete="new-password"
                  placeholder="Re-enter passcode"
                  className="h-11 w-full rounded-lg border border-slate-700/90 bg-[#090D16] px-3.5 font-mono text-sm tracking-widest text-slate-100 placeholder:tracking-normal placeholder:text-slate-500 focus:border-cyan-400 focus:outline-none focus:ring-1 focus:ring-cyan-400/50"
                />
              </div>
            )}

            {error && (
              <div
                role="alert"
                className="rounded-lg border border-rose-500/35 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-200"
              >
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="flex h-11 w-full items-center justify-center gap-2 rounded-lg bg-cyan-400 px-4 text-sm font-semibold text-slate-950 transition-colors hover:bg-cyan-300 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-400 disabled:cursor-not-allowed disabled:opacity-60"
            >
              <ShieldCheck className="h-4 w-4" aria-hidden="true" />
              <span>
                {submitting
                  ? 'Verifying…'
                  : isSetupMode
                    ? 'Set Passcode & Unlock'
                    : 'Unlock Console'}
              </span>
            </button>
          </form>
        )}

        <div className="mt-6 border-t border-slate-800/80 pt-4 text-[11px] leading-relaxed text-slate-400">
          <div className="flex items-center justify-between font-mono text-[11px] text-slate-500">
            <span>ENV APP_SECRET</span>
            <span className={authStatus?.envSecretConfigured ? 'text-emerald-400' : 'text-amber-400'}>
              {authStatus?.envSecretConfigured ? 'CONFIGURED' : 'FALLBACK MODE'}
            </span>
          </div>
          <p className="mt-2">
            Session tokens stay in memory only and never touch third-party OAuth providers. Set{' '}
            <code className="font-mono text-slate-300">APP_SECRET</code> in your deployment environment
            to enforce a fixed secret across restarts and cron requests.
          </p>
        </div>
      </div>
    </main>
  );
}
