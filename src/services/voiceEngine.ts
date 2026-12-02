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

const WAKE_REGEX = /\b(?:hey\s+|ok\s+|okay\s+)?(?:zen|then|jen|sen|zan)\b[,.\s]*(.*)/i;

export class ZenVoiceEngine {
  private recognition: any = null;
  private isWakeArmed = false;
  private isAwakeCapturing = false;
  private isSpeaking = false;
  private buffer = '';
  private silenceTimer: number | null = null;
  private readonly silenceDelayMs = 1800; // Wait 1.8s after pause before sending
  private callbacks: VoiceCallbacks;
  private preferredVoice: SpeechSynthesisVoice | null = null;
  private currentAudio: HTMLAudioElement | null = null;
  private currentAudioUrl: string | null = null;
  private ttsAbortController: AbortController | null = null;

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
    rec.lang = 'en-IN';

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

      if (!this.isAwakeCapturing) {
        const recentSpeech = (finalChunk + interim).trim();
        if (!recentSpeech) return;

        const wakeMatch = recentSpeech.match(WAKE_REGEX);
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

      if (finalChunk) {
        this.buffer += finalChunk;
      }
      const liveDisplay = (this.buffer + interim).trim();
      this.callbacks.onTranscriptUpdate(liveDisplay);
      this.resetSilenceTimer();
    };

    rec.onend = () => {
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

  private onSpeechStart() {
    this.isSpeaking = true;
    try {
      this.recognition?.stop();
    } catch {}
    this.emitState();
  }

  private onSpeechEnd() {
    this.isSpeaking = false;
    this.emitState();
    if (this.isWakeArmed) {
      try {
        this.recognition?.start();
      } catch {}
    }
  }

  public async speak(text: string, muted = false) {
    if (muted || typeof window === 'undefined') return;
    this.stopSpeaking();

    const clean = text.replace(/[*#_`~]/g, '').trim();
    if (!clean) return;

    this.onSpeechStart();

    // 1. Primary: Free neural Edge TTS stream via /api/tts (no API key required)
    try {
      const controller = new AbortController();
      this.ttsAbortController = controller;
      const timeoutId = window.setTimeout(() => controller.abort(), 4500);

      const res = await fetch(
        `/api/tts?text=${encodeURIComponent(clean.slice(0, 600))}&voice=en-GB-RyanNeural`,
        { signal: controller.signal }
      );
      window.clearTimeout(timeoutId);

      if (!res.ok) throw new Error(`TTS endpoint status ${res.status}`);

      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      this.currentAudioUrl = url;

      const audio = new Audio(url);
      this.currentAudio = audio;

      audio.onended = () => {
        this.cleanupAudio();
        this.onSpeechEnd();
      };
      audio.onerror = () => {
        this.cleanupAudio();
        this.speakWithBrowserFallback(clean);
      };

      await audio.play();
      return;
    } catch (err: any) {
      if (err?.name === 'AbortError' && !this.isSpeaking) return;
      this.cleanupAudio();
      this.speakWithBrowserFallback(clean);
    }
  }

  private speakWithBrowserFallback(cleanText: string) {
    if (!('speechSynthesis' in window)) {
      this.onSpeechEnd();
      return;
    }

    const utterance = new SpeechSynthesisUtterance(cleanText);
    if (this.preferredVoice) utterance.voice = this.preferredVoice;
    utterance.rate = 1.02;
    utterance.pitch = 0.92;

    utterance.onend = utterance.onerror = () => {
      this.onSpeechEnd();
    };

    window.speechSynthesis.speak(utterance);
  }

  private cleanupAudio() {
    if (this.currentAudio) {
      this.currentAudio.pause();
      this.currentAudio.src = '';
      this.currentAudio = null;
    }
    if (this.currentAudioUrl) {
      URL.revokeObjectURL(this.currentAudioUrl);
      this.currentAudioUrl = null;
    }
  }

  public stopSpeaking() {
    if (this.ttsAbortController) {
      this.ttsAbortController.abort();
      this.ttsAbortController = null;
    }
    this.cleanupAudio();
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
