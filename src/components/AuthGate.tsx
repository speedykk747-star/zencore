import { FormEvent, useState } from 'react';
import { Eye, EyeOff, KeyRound, Lock, ShieldCheck } from 'lucide-react';
import type { AuthStatusResponse } from '../types/zen';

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
      <div className="w-full max-w-md border border-zinc-800 bg-zinc-950/95 p-6 sm:p-8 shadow-2xl shadow-black">
        <div className="flex items-center gap-3.5">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center border border-zinc-700 bg-black text-zinc-200">
            {isSetupMode ? (
              <KeyRound className="h-4 w-4" aria-hidden="true" />
            ) : (
              <Lock className="h-4 w-4" aria-hidden="true" />
            )}
          </div>
          <div>
            <h1 className="font-display text-lg font-semibold tracking-tight text-zinc-100">
              {isSetupMode ? 'Initialize Access Passcode' : 'ZEN Core // Access Gate'}
            </h1>
            <p className="text-xs text-zinc-500">
              {isSetupMode
                ? 'APP_SECRET is not set yet. Set a session PIN to unlock ZEN Core.'
                : 'Enter operator passcode to authenticate session.'}
            </p>
          </div>
        </div>

        <div className="my-6 h-px bg-zinc-800/80" />

        {isLoadingStatus ? (
          <div className="space-y-3 py-4">
            <div className="h-10 w-full animate-pulse bg-zinc-900" />
            <div className="h-10 w-full animate-pulse bg-zinc-900/60" />
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label
                htmlFor="zen-passcode"
                className="mb-1.5 block font-mono text-[11px] uppercase tracking-wider text-zinc-400"
              >
                {isSetupMode ? 'Create Operator Passcode' : 'Operator Passcode'}
              </label>
              <div className="relative">
                <input
                  id="zen-passcode"
                  type={showPasscode ? 'text' : 'password'}
                  value={passcode}
                  onChange={(e) => setPasscode(e.target.value)}
                  autoComplete={isSetupMode ? 'new-password' : 'current-password'}
                  autoFocus
                  placeholder={isSetupMode ? 'Minimum 4 characters' : 'Enter passcode'}
                  className="h-11 w-full border border-zinc-800 bg-black pl-3.5 pr-11 font-mono text-sm tracking-widest text-zinc-100 placeholder:tracking-normal placeholder:text-zinc-600 focus:border-zinc-400 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => setShowPasscode((prev) => !prev)}
                  aria-label={showPasscode ? 'Hide passcode' : 'Show passcode'}
                  className="absolute right-2 top-1/2 -translate-y-1/2 p-1.5 text-zinc-500 transition-colors hover:text-zinc-200 focus-visible:outline-1 focus-visible:outline-zinc-400"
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
                  htmlFor="zen-passcode-confirm"
                  className="mb-1.5 block font-mono text-[11px] uppercase tracking-wider text-zinc-400"
                >
                  Confirm Passcode
                </label>
                <input
                  id="zen-passcode-confirm"
                  type={showPasscode ? 'text' : 'password'}
                  value={confirmPasscode}
                  onChange={(e) => setConfirmPasscode(e.target.value)}
                  autoComplete="new-password"
                  placeholder="Re-enter passcode"
                  className="h-11 w-full border border-zinc-800 bg-black px-3.5 font-mono text-sm tracking-widest text-zinc-100 placeholder:tracking-normal placeholder:text-zinc-600 focus:border-zinc-400 focus:outline-none"
                />
              </div>
            )}

            {error && (
              <div
                role="alert"
                className="border border-zinc-600 bg-zinc-900 px-3.5 py-2.5 font-mono text-xs text-zinc-200"
              >
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="flex h-11 w-full items-center justify-center gap-2 bg-zinc-100 px-4 font-mono text-xs font-semibold uppercase tracking-widest text-black transition-colors hover:bg-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-zinc-300 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <ShieldCheck className="h-4 w-4" aria-hidden="true" />
              <span>
                {submitting
                  ? 'VERIFYING…'
                  : isSetupMode
                    ? 'INITIALIZE & UNLOCK'
                    : 'UNLOCK SESSION'}
              </span>
            </button>
          </form>
        )}

        <div className="mt-6 border-t border-zinc-800/80 pt-4 font-mono text-[11px] leading-relaxed text-zinc-500">
          <div className="flex items-center justify-between">
            <span>ENV APP_SECRET</span>
            <span className="text-zinc-300">
              {authStatus?.envSecretConfigured ? 'CONFIGURED' : 'FALLBACK MODE'}
            </span>
          </div>
        </div>
      </div>
    </main>
  );
}
