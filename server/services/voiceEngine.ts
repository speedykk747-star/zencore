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

export class ZenVoiceEngine {
  private recognition: any = null;
  private isWakeArmed = false;
  private isAwakeCapturing = false;
  private isSpeaking = false;
  private buffer = '';
  private silenceTimer: number | null = null;
  private readonly silenceDelayMs = 1800; // Wait 1.8s after you stop speaking before sending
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
        voices.find((v) => /Ryan.*Natural|Guy.*Natural|Google UK English Male/i.test(v.name)) ||
        voices.find((v) => /en-GB|en-IN|en-US/i.test(v.lang) && /Male|Daniel|Rishi|Ravi/i.test(v.name)) ||
        voices.find((v) => v.lang.startsWith('en')) ||
        null;
    };
    pickVoice();
    window.speechSynthesis.onvoiceschanged = pickVoice;
  }

  private initSpeechRecognition() {
    if (typeof window === 'undefined') return;
    const SpeechRec = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!SpeechRec) return;

    const rec = new SpeechRec();
    rec.continuous = true;
    rec.interimResults = true;
    rec.lang = 'en-IN'; // Tuned for Indian English accent accuracy

    rec.onresult = (event: any) => {
      if (this.isSpeaking) return;

      let interim = '';
      let finalChunk = '';
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const transcript = event.results[i][0].transcript;
        if (event.results[i].isFinal) {
          finalChunk += transcript + ' ';
        } else {
          interim += transcript;
        }
      }

      const combined = (this.buffer + finalChunk + interim).trim();
      if (!combined) return;

      // Check for wake word ("zen" or "hey zen") if in passive wake mode
      if (!this.isAwakeCapturing) {
        const wakeMatch = combined.match(/\b(?:hey\s+)?zen\b[,.\s]*(.*)/i);
        if (wakeMatch) {
          this.isAwakeCapturing = true;
          this.playActivationChime();
          const afterWake = (wakeMatch[1] || '').trim();
          this.buffer = afterWake ? afterWake + ' ' : '';
          this.callbacks.onTranscriptUpdate(this.buffer.trim());
          this.emitState();
          this.resetSilenceTimer();
        }
        return;
      }

      // Already actively capturing a command
      if (finalChunk) {
        this.buffer += finalChunk;
      }
      const liveDisplay = (this.buffer + interim).trim();
      this.callbacks.onTranscriptUpdate(liveDisplay);
      this.resetSilenceTimer();
    };

    rec.onend = () => {
      // Auto-restart loop so browser never silently kills the microphone
      if ((this.isWakeArmed || this.isAwakeCapturing) && !this.isSpeaking) {
        window.setTimeout(() => {
          try {
            rec.start();
          } catch {
            // Ignore already-started race condition
          }
        }, 120);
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

  // Triggered by Alt+Z hotkey or Mic button—starts capturing immediately without wake word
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

  public speak(text: string, muted = false) {
    if (muted || typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    this.stopSpeaking();

    const clean = text.replace(/[*#_`~]/g, '').trim();
    if (!clean) return;

    const utterance = new SpeechSynthesisUtterance(clean);
    if (this.preferredVoice) utterance.voice = this.preferredVoice;
    utterance.rate = 1.04;
    utterance.pitch = 0.94;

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
