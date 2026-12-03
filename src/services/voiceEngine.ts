export const ZEN_DEFAULT_VOICE_SETTINGS = {
  rate: 1.03,
  pitch: 0.92,
};

export function pickZenVoice(
  voices: SpeechSynthesisVoice[],
  customVoiceName = '',
): SpeechSynthesisVoice | null {
  if (!Array.isArray(voices) || voices.length === 0) return null;
  if (customVoiceName) {
    const custom = voices.find(
      (v) => v.name === customVoiceName || v.voiceURI === customVoiceName,
    );
    if (custom) return custom;
  }
  return (
    voices.find((v) => /Ryan.*Natural|Guy.*Natural|Prabhat.*Natural/i.test(v.name)) ||
    voices.find((v) => /Google UK English Male/i.test(v.name)) ||
    voices.find(
      (v) => /en-GB|en-IN|en-US/i.test(v.lang) && /Male|Daniel|Rishi|Ravi/i.test(v.name),
    ) ||
    voices.find((v) => v.lang.startsWith('en')) ||
    null
  );
}

export function hydrateZenVoices(
  onVoicesReady?: (voices: SpeechSynthesisVoice[]) => void,
): () => void {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
    return () => {};
  }
  const handleVoices = () => {
    const voices = window.speechSynthesis.getVoices();
    onVoicesReady?.(voices);
  };
  handleVoices();
  window.speechSynthesis.addEventListener('voiceschanged', handleVoices);
  return () => {
    window.speechSynthesis.removeEventListener('voiceschanged', handleVoices);
  };
}

export function speakWithZenVoice(
  text: string,
  opts: {
    voiceName?: string;
    rate?: number;
    pitch?: number;
    muted?: boolean;
    onStart?: () => void;
    onEnd?: () => void;
  } = {},
): void {
  const clean = text.replace(/[*#_`~]/g, '').trim();
  if (
    typeof window === 'undefined' ||
    !('speechSynthesis' in window) ||
    opts.muted ||
    !clean
  ) {
    opts.onEnd?.();
    return;
  }

  window.speechSynthesis.cancel();
  const utterance = new SpeechSynthesisUtterance(clean);
  const voices = window.speechSynthesis.getVoices();
  const selected = pickZenVoice(voices, opts.voiceName || '');
  if (selected) {
    utterance.voice = selected;
  }
  utterance.rate =
    typeof opts.rate === 'number' && Number.isFinite(opts.rate)
      ? opts.rate
      : ZEN_DEFAULT_VOICE_SETTINGS.rate;
  utterance.pitch =
    typeof opts.pitch === 'number' && Number.isFinite(opts.pitch)
      ? opts.pitch
      : ZEN_DEFAULT_VOICE_SETTINGS.pitch;

  utterance.onstart = () => {
    opts.onStart?.();
  };
  utterance.onend = utterance.onerror = () => {
    opts.onEnd?.();
  };

  window.speechSynthesis.speak(utterance);
}

export interface VoiceCallbacks {
  onTranscriptUpdate: (liveText: string) => void;
  onFinalCommand: (commandText: string) => void;
  onStateChange: (state: {
    isListening: boolean;
    isWakeArmed: boolean;
    isAwakeCapturing: boolean;
    isSpeaking: boolean;
    clapLevel?: number;
    clapCount?: number;
  }) => void;
}

const SLEEP_COMMAND_REGEX =
  /^(?:(?:zen|then|jen|sen|send|jain)[,.\s]*)?(?:sleep|go to sleep|turn off wake(?: mode)?|stop listening|mic off|disarm wake)[.!?]*$/i;

// Dedicated AudioWorklet DSP code executed on the audio rendering thread (128 samples per block @ 48kHz)
const CLAP_WORKLET_CODE = `
class DoubleClapProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.rollingRms = 0.008;
    this.state = 'IDLE'; // 'IDLE' | 'FIRST_DECAY' | 'WAITING_SECOND'
    this.firstClapMs = 0;
    this.lastMeterMs = 0;
    this.sampleCounter = 0;
  }

  process(inputs) {
    const channel = inputs[0] && inputs[0][0];
    if (!channel || channel.length === 0) return true;

    this.sampleCounter += channel.length;
    const nowMs = (this.sampleCounter / sampleRate) * 1000;

    let peak = 0;
    let sumSq = 0;
    for (let i = 0; i < channel.length; i++) {
      const s = channel[i];
      const abs = s < 0 ? -s : s;
      if (abs > peak) peak = abs;
      sumSq += s * s;
    }
    const rms = Math.sqrt(sumSq / channel.length);
    const crest = rms > 0.0005 ? peak / rms : 0;

    // Update slow background noise baseline only when no spike is occurring
    const fluxRatio = this.rollingRms > 0.0008 ? rms / this.rollingRms : 0;
    if (fluxRatio < 2.2) {
      this.rollingRms = this.rollingRms * 0.985 + Math.max(rms, 0.002) * 0.015;
    }

    // Sharp percussive transient: sudden energy jump > 4.2x background + crisp crest factor > 2.5
    const isTransient = peak > 0.09 && fluxRatio > 4.2 && crest > 2.5;
    const isDecayed = fluxRatio < 2.0 || peak < 0.05;

    if (this.state === 'IDLE') {
      if (isTransient) {
        this.state = 'FIRST_DECAY';
        this.firstClapMs = nowMs;
        this.port.postMessage({ type: 'clap_progress', count: 1 });
      }
    } else if (this.state === 'FIRST_DECAY') {
      const elapsed = nowMs - this.firstClapMs;
      if (elapsed > 720) {
        this.state = 'IDLE';
        this.port.postMessage({ type: 'clap_progress', count: 0 });
      } else if (isDecayed && elapsed >= 55) {
        this.state = 'WAITING_SECOND';
      }
    } else if (this.state === 'WAITING_SECOND') {
      const gap = nowMs - this.firstClapMs;
      if (gap > 720) {
        this.state = 'IDLE';
        this.port.postMessage({ type: 'clap_progress', count: 0 });
      } else if (isTransient && gap >= 140) {
        this.state = 'IDLE';
        this.firstClapMs = 0;
        this.port.postMessage({ type: 'double_clap' });
      }
    }

    // Throttle visual meter telemetry to ~20fps so main thread stays effortless
    if (nowMs - this.lastMeterMs >= 50) {
      this.lastMeterMs = nowMs;
      const normalizedLevel = Math.min(1, peak * 2.5);
      this.port.postMessage({ type: 'meter', level: normalizedLevel });
    }

    return true;
  }
}

registerProcessor('double-clap-processor', DoubleClapProcessor);
`;

export class ZenVoiceEngine {
  private recognition: any = null;
  private isWakeArmed = false;
  private isAwakeCapturing = false;
  private isSpeaking = false;

  // AudioWorklet double-clap pipeline
  private audioCtx: AudioContext | null = null;
  private micStream: MediaStream | null = null;
  private workletNode: AudioWorkletNode | null = null;
  private clapLevel = 0;
  private clapCount = 0;

  // Speech capture & debounce state
  private committedBuffer = '';
  private latestLiveText = '';
  private silenceTimer: number | null = null;
  private readonly silenceDelayMs = 2400;
  private callbacks: VoiceCallbacks;
  private preferredVoice: SpeechSynthesisVoice | null = null;
  private customVoiceName: string = '';
  private speechRate: number = ZEN_DEFAULT_VOICE_SETTINGS.rate;
  private speechPitch: number = ZEN_DEFAULT_VOICE_SETTINGS.pitch;

  constructor(callbacks: VoiceCallbacks) {
    this.callbacks = callbacks;
    this.initVoiceSelection();
    this.initSpeechRecognition();
    this.bindUserGestureAudioUnlock();
  }

  private bindUserGestureAudioUnlock() {
    if (typeof window === 'undefined') return;
    const unlock = () => {
      if (this.audioCtx && this.audioCtx.state === 'suspended') {
        this.audioCtx.resume().catch(() => { });
      }
    };
    window.addEventListener('pointerdown', unlock, { passive: true });
    window.addEventListener('keydown', unlock, { passive: true });
  }

  private initVoiceSelection() {
    hydrateZenVoices((voices) => {
      this.preferredVoice = pickZenVoice(voices, this.customVoiceName);
    });
  }

  private initSpeechRecognition() {
    if (typeof window === 'undefined') return;
    const SpeechRec =
      (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!SpeechRec) return;

    const rec = new SpeechRec();
    rec.continuous = true;
    rec.interimResults = true;
    rec.lang = 'en-US';

    rec.onresult = (event: any) => {
      if (this.isSpeaking || !this.isAwakeCapturing) return;

      let finalChunk = '';
      let interimChunk = '';

      for (let i = event.resultIndex; i < event.results.length; i++) {
        const transcript = String(event.results[i][0]?.transcript || '');
        if (event.results[i].isFinal) {
          finalChunk += transcript + ' ';
        } else {
          interimChunk += transcript;
        }
      }

      if (finalChunk) {
        this.committedBuffer = [this.committedBuffer, finalChunk.trim()]
          .filter(Boolean)
          .join(' ')
          .trim();
      }

      const fullLive = [this.committedBuffer, interimChunk.trim()]
        .filter(Boolean)
        .join(' ')
        .trim();

      this.latestLiveText = fullLive;
      this.callbacks.onTranscriptUpdate(fullLive);
      this.resetSilenceTimer();
    };

    rec.onend = () => {
      // Only keep SpeechRecognition alive while actively capturing a command—never during idle clap standby
      if (this.isAwakeCapturing && !this.isSpeaking) {
        window.setTimeout(() => {
          if (!this.isAwakeCapturing || this.isSpeaking) return;
          try {
            rec.start();
          } catch { }
        }, 80);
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

  // Starts exclusive, off-main-thread AudioWorklet double-clap listener
  private async startDoubleClapListener() {
    if (this.micStream && this.audioCtx) {
      if (this.audioCtx.state === 'suspended') {
        await this.audioCtx.resume().catch(() => { });
      }
      return;
    }

    try {
      // Ensure SpeechRecognition is completely off so Windows doesn't clamp mic into voice-call AGC mode
      try {
        this.recognition?.abort();
      } catch { }

      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false,
          channelCount: 1,
        },
      });
      this.micStream = stream;

      const ctx = new AudioContext();
      this.audioCtx = ctx;
      if (ctx.state === 'suspended') {
        await ctx.resume();
      }

      const blob = new Blob([CLAP_WORKLET_CODE], { type: 'application/javascript' });
      const workletUrl = URL.createObjectURL(blob);
      await ctx.audioWorklet.addModule(workletUrl);
      URL.revokeObjectURL(workletUrl);

      const source = ctx.createMediaStreamSource(stream);

      // Band-pass filter (1.0 kHz – 5.0 kHz) isolates crisp hand claps & blocks fan/traffic rumble
      const bandPass = ctx.createBiquadFilter();
      bandPass.type = 'bandpass';
      bandPass.frequency.value = 2300;
      bandPass.Q.value = 0.75;

      const workletNode = new AudioWorkletNode(ctx, 'double-clap-processor');
      this.workletNode = workletNode;

      workletNode.port.onmessage = (event: MessageEvent) => {
        const msg = event.data;
        if (!this.isWakeArmed || this.isAwakeCapturing || this.isSpeaking) return;

        if (msg.type === 'double_clap') {
          this.clapCount = 2;
          this.emitState();
          this.wakeForCommand();
        } else if (msg.type === 'clap_progress') {
          this.clapCount = msg.count;
          this.emitState();
        } else if (msg.type === 'meter') {
          this.clapLevel = msg.level;
          this.emitState();
        }
      };

      // Keep worklet graph active via silent zero-gain sink so Chromium never suspends audio rendering
      const silentGain = ctx.createGain();
      silentGain.gain.value = 0;

      source.connect(bandPass);
      bandPass.connect(workletNode);
      workletNode.connect(silentGain);
      silentGain.connect(ctx.destination);
    } catch (err) {
      console.warn('[ZEN Voice] Double-clap microphone initialization failed:', err);
      this.isWakeArmed = false;
      this.emitState();
    }
  }

  private stopDoubleClapListener() {
    if (this.workletNode) {
      this.workletNode.port.onmessage = null;
      this.workletNode.disconnect();
      this.workletNode = null;
    }
    if (this.micStream) {
      this.micStream.getTracks().forEach((track) => track.stop());
      this.micStream = null;
    }
    if (this.audioCtx) {
      this.audioCtx.close().catch(() => { });
      this.audioCtx = null;
    }
    this.clapLevel = 0;
    this.clapCount = 0;
  }

  private wakeForCommand() {
    if (this.isAwakeCapturing) return;
    this.isAwakeCapturing = true;
    this.clapCount = 0;
    this.committedBuffer = '';
    this.latestLiveText = '';
    this.playActivationChime();

    try {
      this.recognition?.start();
    } catch { }

    this.emitState();
    this.resetSilenceTimer();
  }

  private resetSilenceTimer() {
    if (this.silenceTimer) window.clearTimeout(this.silenceTimer);
    this.silenceTimer = window.setTimeout(() => {
      const command = (this.committedBuffer || this.latestLiveText).trim();
      this.committedBuffer = '';
      this.latestLiveText = '';
      this.isAwakeCapturing = false;
      this.callbacks.onTranscriptUpdate('');

      // Immediately release SpeechRecognition back to exclusive double-clap standby
      try {
        this.recognition?.abort();
      } catch { }
      this.emitState();

      if (!command) return;

      if (SLEEP_COMMAND_REGEX.test(command)) {
        void this.armWakeMode(false);
        this.speak('Wake mode off, K.', false, false);
        return;
      }

      if (command.length > 1) {
        this.callbacks.onFinalCommand(command);
      }
    }, this.silenceDelayMs);
  }

  public async armWakeMode(enable: boolean) {
    this.isWakeArmed = enable;
    if (!enable) {
      this.isAwakeCapturing = false;
      this.committedBuffer = '';
      this.latestLiveText = '';
      if (this.silenceTimer) window.clearTimeout(this.silenceTimer);
      try {
        this.recognition?.abort();
      } catch { }
      this.stopDoubleClapListener();
    } else {
      await this.startDoubleClapListener();
    }
    this.emitState();
  }

  public triggerImmediateListen() {
    this.stopSpeaking();
    this.isWakeArmed = true;
    void this.startDoubleClapListener();
    this.wakeForCommand();
  }

  public updateVoiceSettings(opts: { voiceName?: string; rate?: number; pitch?: number }) {
    if (typeof opts.voiceName === 'string') {
      this.customVoiceName = opts.voiceName;
    }
    if (typeof opts.rate === 'number' && Number.isFinite(opts.rate)) {
      this.speechRate = Math.min(2, Math.max(0.5, opts.rate));
    }
    if (typeof opts.pitch === 'number' && Number.isFinite(opts.pitch)) {
      this.speechPitch = Math.min(2, Math.max(0.5, opts.pitch));
    }
  }

  public speak(text: string, muted = false, reopenFollowUp = true) {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    this.stopSpeaking();

    const clean = text.replace(/[*#_`~]/g, '').trim();

    if (muted || !clean) {
      if (reopenFollowUp && this.isWakeArmed) {
        this.wakeForCommand();
      }
      return;
    }

    speakWithZenVoice(clean, {
      voiceName: this.customVoiceName || this.preferredVoice?.name || '',
      rate: this.speechRate,
      pitch: this.speechPitch,
      muted: false,
      onStart: () => {
        this.isSpeaking = true;
        try {
          this.recognition?.abort();
        } catch { }
        this.emitState();
      },
      onEnd: () => {
        this.isSpeaking = false;
        if (reopenFollowUp && this.isWakeArmed) {
          this.wakeForCommand();
        } else {
          this.emitState();
        }
      },
    });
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
      clapLevel: this.clapLevel,
      clapCount: this.clapCount,
    });
  }
}