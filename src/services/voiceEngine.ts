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

const WAKE_REGEX =
  /\b(?:(?:dei|day|they|hey|bay|die|the|ok|okay|yo|hi)\s+)?(?:zen|then|jen|sen|zan|zed|ten|send|sin|jain|shan)\b[,.\s!?]*(.*)|\b(?:daisy|days\s+in|they\s+send)\b[,.\s!?]*(.*)/i;

const SLEEP_COMMAND_REGEX =
  /^(?:zen[,.\s]*)?(?:sleep|go to sleep|turn off wake(?: mode)?|stop listening|mic off|disarm wake)[.!?]*$/i;

export class ZenVoiceEngine {
  private recognition: any = null;
  private isWakeArmed = false;
  private isAwakeCapturing = false;
  private isSpeaking = false;

  private committedBuffer = '';
  private wakeSlotIndex = -1;
  private wakeSlotCommitted = false;

  private silenceTimer: number | null = null;
  private readonly silenceDelayMs = 2400;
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
      this.wakeSlotIndex = -1;
      this.wakeSlotCommitted = false;
      this.emitState();
    };

    rec.onresult = (event: any) => {
      if (this.isSpeaking || !this.isWakeArmed) return;

      // 1. Passive Wake Scan: look for "Zen" in new result slots
      if (!this.isAwakeCapturing) {
        for (let i = event.resultIndex; i < event.results.length; i++) {
          const result = event.results[i];
          for (let alt = 0; alt < result.length; alt++) {
            const candidate = String(result[alt]?.transcript || '').trim();
            const match = candidate.match(WAKE_REGEX);
            if (match) {
              this.isAwakeCapturing = true;
              this.wakeSlotIndex = i;
              this.wakeSlotCommitted = Boolean(result.isFinal);
              this.committedBuffer = result.isFinal ? (match[1] || '').trim() : '';

              const liveAfterWake = (match[1] || '').trim();
              this.playActivationChime();
              this.callbacks.onTranscriptUpdate(liveAfterWake);
              this.emitState();
              this.resetSilenceTimer();
              break;
            }
          }
          if (this.isAwakeCapturing) break;
        }
        if (!this.isAwakeCapturing) return;
      }

      // 2. Active Capture Mode: keep reading the wake slot as it grows + any subsequent slots
      let wakeTailText = '';
      let laterFinalText = '';
      let laterInterimText = '';

      for (let i = 0; i < event.results.length; i++) {
        const result = event.results[i];
        const primaryTranscript = String(result[0]?.transcript || '').trim();

        // Handle the ongoing slot where "Zen" was spoken so words right after "Zen" are never dropped
        if (i === this.wakeSlotIndex) {
          if (this.wakeSlotCommitted) continue;

          let matchedTail = '';
          for (let alt = 0; alt < result.length; alt++) {
            const altText = String(result[alt]?.transcript || '').trim();
            const m = altText.match(WAKE_REGEX);
            if (m) {
              matchedTail = (m[1] || '').trim();
              break;
            }
          }
          // Fallback if browser rewrote the wake word slightly mid-utterance
          if (!matchedTail && primaryTranscript) {
            matchedTail = primaryTranscript.replace(
              /^(?:hey\s+|ok\s+|okay\s+|yo\s+)?(?:zen|then|jen|sen|zan|zed|ten)\b[,.\s!?]*/i,
              ''
            ).trim();
          }

          if (result.isFinal) {
            this.committedBuffer = matchedTail;
            this.wakeSlotCommitted = true;
          } else {
            wakeTailText = matchedTail;
          }
          continue;
        }

        // Ignore slots from before the wake word was triggered
        if (this.wakeSlotIndex !== -1 && i < this.wakeSlotIndex) continue;

        // Slots after the wake slot
        if (result.isFinal) {
          if (i >= event.resultIndex) {
            laterFinalText += (laterFinalText ? ' ' : '') + primaryTranscript;
          }
        } else {
          laterInterimText += (laterInterimText ? ' ' : '') + primaryTranscript;
        }
      }

      if (laterFinalText) {
        this.committedBuffer = [this.committedBuffer, laterFinalText].filter(Boolean).join(' ').trim();
      }

      const fullLiveDisplay = [this.committedBuffer, wakeTailText, laterInterimText]
        .filter(Boolean)
        .join(' ')
        .trim();

      this.callbacks.onTranscriptUpdate(fullLiveDisplay);
      this.resetSilenceTimer();
    };

    rec.onend = () => {
      this.wakeSlotIndex = -1;
      this.wakeSlotCommitted = false;

      // Only restart if Wake Mode is still armed by the user and ZEN is not currently speaking
      if (this.isWakeArmed && !this.isSpeaking) {
        window.setTimeout(() => {
          if (!this.isWakeArmed || this.isSpeaking) return;
          try {
            rec.start();
          } catch {
            // Ignore race condition if already running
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
      const command = this.committedBuffer.trim();
      this.committedBuffer = '';
      this.wakeSlotIndex = -1;
      this.wakeSlotCommitted = false;
      this.isAwakeCapturing = false;
      this.callbacks.onTranscriptUpdate('');
      this.emitState();

      if (!command) return;

      // Hard kill-switch voice command: completely turns off wake mode & releases mic
      if (SLEEP_COMMAND_REGEX.test(command)) {
        this.armWakeMode(false);
        this.speak('Wake mode off, K.', false, false);
        return;
      }

      if (command.length > 1) {
        this.callbacks.onFinalCommand(command);
      }
    }, this.silenceDelayMs);
  }

  public armWakeMode(enable: boolean) {
    this.isWakeArmed = enable;
    if (!enable) {
      this.isAwakeCapturing = false;
      this.committedBuffer = '';
      this.wakeSlotIndex = -1;
      this.wakeSlotCommitted = false;
      if (this.silenceTimer) window.clearTimeout(this.silenceTimer);
      try {
        // abort() immediately disconnects the audio stream and turns off browser mic access
        this.recognition?.abort();
      } catch { }
    } else {
      try {
        this.recognition?.start();
      } catch { }
    }
    this.emitState();
  }

  // Triggered by Alt+Z hotkey or Mic button — starts capturing immediately
  public triggerImmediateListen() {
    this.stopSpeaking();
    this.isWakeArmed = true;
    this.isAwakeCapturing = true;
    this.committedBuffer = '';
    this.wakeSlotIndex = -1;
    this.wakeSlotCommitted = false;
    this.playActivationChime();
    try {
      this.recognition?.start();
    } catch { }
    this.emitState();
    this.resetSilenceTimer();
  }

  // Instant zero-latency speech; auto-opens follow-up listening window when finished
  public speak(text: string, muted = false, reopenFollowUp = true) {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    this.stopSpeaking();

    const clean = text.replace(/[*#_`~]/g, '').trim();

    // If muted, still open the interactive follow-up window if Wake Mode is armed
    if (muted || !clean) {
      if (reopenFollowUp && this.isWakeArmed) {
        this.enterFollowUpWindow();
      }
      return;
    }

    const utterance = new SpeechSynthesisUtterance(clean);
    if (this.preferredVoice) utterance.voice = this.preferredVoice;
    utterance.rate = 1.03;
    utterance.pitch = 0.92;

    utterance.onstart = () => {
      this.isSpeaking = true;
      try {
        this.recognition?.abort();
      } catch { }
      this.emitState();
    };

    utterance.onend = utterance.onerror = () => {
      this.isSpeaking = false;
      if (reopenFollowUp && this.isWakeArmed) {
        this.enterFollowUpWindow();
      } else {
        this.emitState();
        if (this.isWakeArmed) {
          try {
            this.recognition?.start();
          } catch { }
        }
      }
    };

    window.speechSynthesis.speak(utterance);
  }

  // Re-opens active listening automatically after ZEN responds so you can reply naturally
  private enterFollowUpWindow() {
    if (!this.isWakeArmed) return;
    this.isAwakeCapturing = true;
    this.committedBuffer = '';
    this.wakeSlotIndex = -1;
    this.wakeSlotCommitted = false;
    try {
      this.recognition?.start();
    } catch { }
    this.emitState();
    this.resetSilenceTimer();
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
    } catch { }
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
