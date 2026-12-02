export interface VoiceCallbacks {
  onTranscriptUpdate: (liveText: string) => void;
  onFinalCommand: (commandText: string) => void;
  onStateChange: (state: {
    isListening: boolean;
    isWakeArmed: boolean;
    isAwakeCapturing: boolean;
    isSpeaking: boolean;
  }) => void;
}

// Covers common Web Speech API phonetic interpretations of "Zen"
const WAKE_REGEX =
  /\b(?:hey\s+|ok\s+|okay\s+|yo\s+)?(?:zen|then|jen|sen|zan|zed|ten)\b[,.\s!?]*(.*)/i;

export class ZenVoiceEngine {
  private recognition: any = null;
  private isWakeArmed = false;
  private isAwakeCapturing = false;
  private isSpeaking = false;
  private buffer = '';
  private lastWakeIndex = -1;
  private silenceTimer: number | null = null;
  private readonly silenceDelayMs = 2400; // Wait 2.4s after pause before auto-sending
  private callbacks: VoiceCallbacks;
  private preferredVoice: SpeechSynthesisVoice | null = null;

  constructor(callbacks: VoiceCallbacks) {
    this.callbacks = callbacks;
    this.initVoiceSelection();
    this.initSpeechRecognition();
  }

  private initVoiceSelection() {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;

    const pickVoice = () => {
      const voices = window.speechSynthesis.getVoices();
      this.preferredVoice =
        voices.find((v) => /Ryan.*Natural|Guy.*Natural|Prabhat.*Natural/i.test(v.name)) ||
        voices.find((v) => /Google UK English Male/i.test(v.name)) ||
        voices.find(
          (v) => /en-GB|en-IN|en-US/i.test(v.lang) && /Male|Daniel|Rishi|Ravi/i.test(v.name)
        ) ||
        voices.find((v) => v.lang.startsWith('en')) ||
        null;
    };

    pickVoice();
    window.speechSynthesis.onvoiceschanged = pickVoice;
  }

  private initSpeechRecognition() {
    if (typeof window === 'undefined') return;
    const SpeechRec =
      (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!SpeechRec) return;

    const rec = new SpeechRec();
    rec.continuous = true;
    rec.interimResults = true;
    rec.maxAlternatives = 3;
    rec.lang = 'en-IN';

    rec.onstart = () => {
      this.lastWakeIndex = -1;
      this.emitState();
    };

    rec.onresult = (event: any) => {
      if (this.isSpeaking) return;

      // 1. Passive Wake Mode: scan every alternative from new results for "Zen"
      if (!this.isAwakeCapturing) {
        for (let i = Math.max(event.resultIndex, this.lastWakeIndex + 1); i < event.results.length; i++) {
          const result = event.results[i];
          for (let alt = 0; alt < result.length; alt++) {
            const candidate = String(result[alt]?.transcript || '').trim();
            const wakeMatch = candidate.match(WAKE_REGEX);
            if (wakeMatch) {
              this.lastWakeIndex = i;
              this.isAwakeCapturing = true;
              this.playActivationChime();

              // Capture anything spoken right after "Zen" in the same breath
              const afterWake = (wakeMatch[1] || '').trim();
              this.buffer = result.isFinal && afterWake ? afterWake + ' ' : '';
              const liveText = result.isFinal ? this.buffer.trim() : afterWake;

              this.callbacks.onTranscriptUpdate(liveText);
              this.emitState();
              this.resetSilenceTimer();
              return;
            }
          }
        }
        return;
      }

      // 2. Active Capturing Mode: accumulate words cleanly and reset 2.4s silence timer
      let interim = '';
      let finalChunk = '';

      for (let i = event.resultIndex; i < event.results.length; i++) {
        // Ignore the result slot that originally triggered the wake word if already consumed
        if (i === this.lastWakeIndex) continue;

        const transcript = String(event.results[i][0]?.transcript || '');
        if (event.results[i].isFinal) {
          finalChunk += transcript + ' ';
        } else {
          interim += transcript;
        }
      }

      if (finalChunk) {
        this.buffer += finalChunk;
      }

      const liveDisplay = (this.buffer + interim).trim();
      this.callbacks.onTranscriptUpdate(liveDisplay);
      this.resetSilenceTimer();
    };

    rec.onend = () => {
      this.lastWakeIndex = -1;
      // Keep microphone armed continuously unless muted/disabled or ZEN is speaking
      if ((this.isWakeArmed || this.isAwakeCapturing) && !this.isSpeaking) {
        window.setTimeout(() => {
          try {
            rec.start();
          } catch {
            // Ignore race condition if already started
          }
        }, 100);
      } else {
        this.emitState();
      }
    };

    rec.onerror = (e: any) => {
      if (e.error === 'no-speech' || e.error === 'aborted') return;
      console.warn('[ZEN Voice] Recognition warning:', e.error);
    };

    this.recognition = rec;
  }

  private resetSilenceTimer() {
    if (this.silenceTimer) window.clearTimeout(this.silenceTimer);
    this.silenceTimer = window.setTimeout(() => {
      const command = this.buffer.trim();
      this.buffer = '';
      this.isAwakeCapturing = false;
      this.callbacks.onTranscriptUpdate('');
      this.emitState();

      if (command.length > 1) {
        this.callbacks.onFinalCommand(command);
      }
    }, this.silenceDelayMs);
  }

  public armWakeMode(enable: boolean) {
    this.isWakeArmed = enable;
    if (!enable) {
      this.isAwakeCapturing = false;
      this.buffer = '';
      this.lastWakeIndex = -1;
      if (this.silenceTimer) window.clearTimeout(this.silenceTimer);
      try {
        this.recognition?.stop();
      } catch {}
    } else {
      try {
        this.recognition?.start();
      } catch {}
    }
    this.emitState();
  }

  // Triggered by Alt+Z hotkey or Mic button — starts capturing immediately without wake word
  public triggerImmediateListen() {
    this.stopSpeaking();
    this.isWakeArmed = true;
    this.isAwakeCapturing = true;
    this.buffer = '';
    this.playActivationChime();
    try {
      this.recognition?.start();
    } catch {}
    this.emitState();
    this.resetSilenceTimer();
  }

  // Instant zero-network-latency speech synthesis
  public speak(text: string, muted = false) {
    if (muted || typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    this.stopSpeaking();

    const clean = text.replace(/[*#_`~]/g, '').trim();
    if (!clean) return;

    const utterance = new SpeechSynthesisUtterance(clean);
    if (this.preferredVoice) utterance.voice = this.preferredVoice;
    utterance.rate = 1.03;
    utterance.pitch = 0.92;

    utterance.onstart = () => {
      this.isSpeaking = true;
      try {
        this.recognition?.stop();
      } catch {}
      this.emitState();
    };

    utterance.onend = utterance.onerror = () => {
      this.isSpeaking = false;
      this.emitState();
      if (this.isWakeArmed) {
        try {
          this.recognition?.start();
        } catch {}
      }
    };

    window.speechSynthesis.speak(utterance);
  }

  public stopSpeaking() {
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    this.isSpeaking = false;
  }

  private playActivationChime() {
    try {
      const ctx = new AudioContext();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(580, ctx.currentTime);
      osc.frequency.exponentialRampToValueAtTime(880, ctx.currentTime + 0.09);
      gain.gain.setValueAtTime(0.06, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.12);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.12);
    } catch {}
  }

  private emitState() {
    this.callbacks.onStateChange({
      isListening: this.isWakeArmed || this.isAwakeCapturing,
      isWakeArmed: this.isWakeArmed,
      isAwakeCapturing: this.isAwakeCapturing,
      isSpeaking: this.isSpeaking,
    });
  }
}
