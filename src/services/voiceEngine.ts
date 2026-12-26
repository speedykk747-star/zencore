export const ZEN_DEFAULT_VOICE_SETTINGS = {
  rate: 1.04,
  pitch: 0.95,
};

const FEMALE_EXCLUSION_REGEX =
  /female|zira|hazel|samantha|victoria|karen|moira|tessa|lekha|veena|susan|heera|kalpana|aria|jenny|natasha|sonia|libby|google us english$/i;

const PRIORITY_MALE_NAMES = [
  'Microsoft Guy Online (Natural)',
  'Microsoft Christopher Online (Natural)',
  'Microsoft Andrew Online (Natural)',
  'Microsoft David',
  'Google UK English Male',
  'Daniel',
  'Aaron',
  'Rishi',
  'Alex',
  'Fred',
  'Microsoft Ravi',
  'Microsoft Prabhat',
];

const MALE_PERSONA_REGEX =
  /male|guy|david|daniel|rishi|ravi|prabhat|andrew|christopher|arthur|oliver|george/i;

const ENGLISH_LOCALE_REGEX = /^(en-GB|en-IN|en-US|en_GB|en_IN|en_US)/i;

export interface ResolvedVoiceProfile {
  voice: SpeechSynthesisVoice | null;
  lang: string;
  pitch: number;
  rate: number;
}

function isExcludedFemaleVoice(v: SpeechSynthesisVoice): boolean {
  return FEMALE_EXCLUSION_REGEX.test(v.name) || FEMALE_EXCLUSION_REGEX.test(v.voiceURI);
}

function computeTimbreProfile(voice: SpeechSynthesisVoice | null): {
  pitch: number;
  rate: number;
} {
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
  const name = voice?.name || '';
  const lang = voice?.lang || '';

  // Android / Mobile Chrome or en-GB Google voice
  if (
    /Android/i.test(ua) ||
    /Google UK English/i.test(name) ||
    (!voice && /en[-_]GB/i.test(lang))
  ) {
    return { pitch: 0.9, rate: 1.03 };
  }

  // Desktop Windows
  if (
    /Microsoft\s+(David|Guy|Andrew|Christopher|Ravi|Prabhat)/i.test(name) ||
    /Windows/i.test(ua)
  ) {
    return { pitch: 0.96, rate: 1.05 };
  }

  // iOS / macOS
  if (
    /\b(Daniel|Aaron|Rishi|Alex|Fred)\b/i.test(name) ||
    /Mac|iPhone|iPad|iPod/i.test(ua)
  ) {
    return { pitch: 0.95, rate: 1.04 };
  }

  return { pitch: 0.95, rate: 1.04 };
}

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

  const eligible = voices.filter((v) => !isExcludedFemaleVoice(v));
  if (eligible.length === 0) return null;

  // 1. Exact high-clarity male voices in priority order
  for (const target of PRIORITY_MALE_NAMES) {
    const lowerTarget = target.toLowerCase();
    const match = eligible.find((v) => v.name.toLowerCase().includes(lowerTarget));
    if (match) return match;
  }

  // 2. Any English voice matching male persona keywords
  const maleEnglish = eligible.find(
    (v) =>
      ENGLISH_LOCALE_REGEX.test(v.lang) &&
      (MALE_PERSONA_REGEX.test(v.name) || MALE_PERSONA_REGEX.test(v.voiceURI)),
  );
  if (maleEnglish) return maleEnglish;

  // 3. Android Chrome Locale Fallback: prefer en-GB / en_GB over en-US / en_US
  const enGbVoice = eligible.find((v) => /^en[-_]GB/i.test(v.lang));
  if (enGbVoice) return enGbVoice;

  const enInVoice = eligible.find((v) => /^en[-_]IN/i.test(v.lang));
  if (enInVoice) return enInVoice;

  // Only return a generic English voice if there are multiple eligible voices;
  // if a privacy browser exposes only 1 generic default voice, prefer lang='en-GB' fallback.
  if (eligible.length > 1) {
    const enVoice = eligible.find((v) => /^en/i.test(v.lang));
    if (enVoice) return enVoice;
  }

  return null;
}

export async function resolveConsistentMaleVoice(
  customVoiceName = '',
): Promise<ResolvedVoiceProfile> {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
    return { voice: null, lang: 'en-GB', pitch: 0.95, rate: 1.04 };
  }

  let voices = window.speechSynthesis.getVoices();
  if (voices.length === 0) {
    voices = await new Promise<SpeechSynthesisVoice[]>((resolve) => {
      let settled = false;
      const done = (list: SpeechSynthesisVoice[]) => {
        if (settled) return;
        settled = true;
        window.speechSynthesis.removeEventListener('voiceschanged', onVoicesChanged);
        resolve(list);
      };
      const onVoicesChanged = () => {
        const loaded = window.speechSynthesis.getVoices();
        if (loaded.length > 0) done(loaded);
      };
      window.speechSynthesis.addEventListener('voiceschanged', onVoicesChanged);
      window.setTimeout(() => done(window.speechSynthesis.getVoices()), 600);
    });
  }

  const isAndroid =
    typeof navigator !== 'undefined' && /Android/i.test(navigator.userAgent);

  if (isAndroid) {
    const gbVoice = voices.find((v) => /^en[-_]GB$/i.test(v.lang)) || null;
    return {
      voice: gbVoice,
      lang: 'en-GB',
      pitch: 1.0,
      rate: 1.02,
    };
  }

  const voice = pickZenVoice(voices, customVoiceName);
  const timbre = computeTimbreProfile(voice);
  return {
    voice,
    lang: voice?.lang || 'en-GB',
    pitch: timbre.pitch,
    rate: timbre.rate,
  };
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

function splitSentencesUnderLimit(text: string, maxLen = 195): string[] {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (!clean) return [];
  if (clean.length <= maxLen) return [clean];

  const rawSentences = clean.match(/[^.!?]+(?:[.!?]+|$)/g) || [clean];
  const chunks: string[] = [];

  for (const raw of rawSentences) {
    const sentence = raw.trim();
    if (!sentence) continue;
    if (sentence.length <= maxLen) {
      chunks.push(sentence);
      continue;
    }
    // Further split long sentences on commas or spaces
    let remaining = sentence;
    while (remaining.length > maxLen) {
      let splitIdx = remaining.lastIndexOf(',', maxLen);
      if (splitIdx < maxLen * 0.4) {
        splitIdx = remaining.lastIndexOf(' ', maxLen);
      }
      if (splitIdx <= 0) {
        splitIdx = maxLen;
      } else {
        splitIdx += 1;
      }
      chunks.push(remaining.slice(0, splitIdx).trim());
      remaining = remaining.slice(splitIdx).trim();
    }
    if (remaining) chunks.push(remaining);
  }

  return chunks;
}

let activeSpeechGeneration = 0;
let activeTtsAbort: AbortController | null = null;
let activeAudioEl: HTMLAudioElement | null = null;
let activeAudioUrl: string | null = null;

export function cancelZenSpeech(): void {
  activeSpeechGeneration += 1;
  if (activeTtsAbort) {
    activeTtsAbort.abort();
    activeTtsAbort = null;
  }
  if (activeAudioEl) {
    activeAudioEl.onended = null;
    activeAudioEl.onerror = null;
    activeAudioEl.pause();
    activeAudioEl.src = '';
    activeAudioEl = null;
  }
  if (activeAudioUrl) {
    URL.revokeObjectURL(activeAudioUrl);
    activeAudioUrl = null;
  }
  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    window.speechSynthesis.cancel();
  }
}

async function fetchEdgeTtsBlob(
  text: string,
  voice: string,
  signal: AbortSignal,
): Promise<Blob> {
  const res = await fetch('/api/tts', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text, voice: voice || 'en-GB-RyanNeural' }),
    signal,
  });
  if (!res.ok) {
    throw new Error(`TTS HTTP ${res.status}`);
  }
  const blob = await res.blob();
  if (blob.size === 0) {
    throw new Error('TTS route returned empty audio blob');
  }
  return blob;
}

function playAudioBlob(blob: Blob, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      resolve();
      return;
    }
    const url = URL.createObjectURL(blob);
    const audio = new Audio(url);
    activeAudioEl = audio;
    activeAudioUrl = url;

    const cleanup = () => {
      audio.onended = null;
      audio.onerror = null;
      if (activeAudioEl === audio) activeAudioEl = null;
      if (activeAudioUrl === url) {
        URL.revokeObjectURL(url);
        activeAudioUrl = null;
      } else {
        URL.revokeObjectURL(url);
      }
    };

    audio.onended = () => {
      cleanup();
      resolve();
    };
    audio.onerror = () => {
      cleanup();
      reject(new Error('Audio element playback error'));
    };
    audio.play().catch((err) => {
      cleanup();
      reject(err instanceof Error ? err : new Error('Audio playback rejected'));
    });
  });
}

function speakChunkNativeFallback(
  chunk: string,
  profile: ResolvedVoiceProfile,
  effectiveRate: number,
  effectivePitch: number,
  myGen: number,
): Promise<void> {
  return new Promise((resolve) => {
    if (
      myGen !== activeSpeechGeneration ||
      typeof window === 'undefined' ||
      !('speechSynthesis' in window)
    ) {
      resolve();
      return;
    }

    const utterance = new SpeechSynthesisUtterance(chunk);
    if (profile.voice) {
      utterance.voice = profile.voice;
    }
    utterance.lang = profile.lang;
    utterance.rate = effectiveRate;
    utterance.pitch = effectivePitch;

    let settled = false;
    const fallbackMs = Math.max(4000, Math.round((chunk.length * 95) / effectiveRate) + 2500);
    const stallTimer = window.setTimeout(() => {
      if (settled) return;
      settled = true;
      resolve();
    }, fallbackMs);

    utterance.onend = utterance.onerror = () => {
      if (settled) return;
      settled = true;
      window.clearTimeout(stallTimer);
      resolve();
    };

    window.speechSynthesis.speak(utterance);
  });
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
  if (typeof window === 'undefined' || opts.muted || !clean) {
    opts.onEnd?.();
    return;
  }

  cancelZenSpeech();
  const myGen = activeSpeechGeneration;
  const controller = new AbortController();
  activeTtsAbort = controller;

  void (async () => {
    const chunks = splitSentencesUnderLimit(clean, 195);
    if (chunks.length === 0 || myGen !== activeSpeechGeneration) {
      opts.onEnd?.();
      return;
    }

    // Pre-fetch all sentences in parallel so sentence 1 plays immediately while 2+ buffer
    const edgeVoice =
      opts.voiceName && /^[a-z]{2}-[A-Z]{2}-/.test(opts.voiceName)
        ? opts.voiceName
        : 'en-GB-RyanNeural';
    const prefetchPromises = chunks.map((chunk) =>
      fetchEdgeTtsBlob(chunk, edgeVoice, controller.signal),
    );

    let fallbackProfile: ResolvedVoiceProfile | null = null;
    opts.onStart?.();

    for (let i = 0; i < chunks.length; i++) {
      if (myGen !== activeSpeechGeneration || controller.signal.aborted) return;

      try {
        const blob = await prefetchPromises[i];
        if (myGen !== activeSpeechGeneration || controller.signal.aborted) return;
        await playAudioBlob(blob, controller.signal);
      } catch (err) {
        if (myGen !== activeSpeechGeneration || controller.signal.aborted) return;
        console.warn('TTS route failed, falling back:', err);

        if (!fallbackProfile) {
          fallbackProfile = await resolveConsistentMaleVoice(opts.voiceName || '');
        }
        if (myGen !== activeSpeechGeneration || controller.signal.aborted) return;

        const effectiveRate =
          typeof opts.rate === 'number' && Number.isFinite(opts.rate)
            ? opts.rate
            : fallbackProfile.rate;
        const effectivePitch =
          typeof opts.pitch === 'number' && Number.isFinite(opts.pitch)
            ? opts.pitch
            : fallbackProfile.pitch;

        await speakChunkNativeFallback(
          chunks[i],
          fallbackProfile,
          effectiveRate,
          effectivePitch,
          myGen,
        );
      }
    }

    if (myGen === activeSpeechGeneration) {
      opts.onEnd?.();
    }
  })();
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

type SttEngineType = 'native' | 'moonshine' | 'halted';

export class ZenVoiceEngine {
  // 2-tier STT state machine
  private activeEngine: SttEngineType = 'native';
  private hasEverSucceededNative = false;
  private isEngineCurrentlyRunning = false;
  private recognition: any = null;
  private moonshineMic: any = null;
  private sttWorker: Worker | null = null;
  private sttAudioCtx: AudioContext | null = null;
  private sttStream: MediaStream | null = null;
  private sttProcessor: ScriptProcessorNode | null = null;
  private sttPcmBuffer: Float32Array[] = [];
  private moonshineLoading = false;

  private isWakeArmed = false;
  private isAwakeCapturing = false;
  private isSpeaking = false;

  // AudioWorklet double-clap pipeline
  private audioCtx: AudioContext | null = null;
  private micStream: MediaStream | null = null;
  private workletNode: AudioWorkletNode | null = null;
  private clapLevel = 0;
  private clapCount = 0;

  // Speech capture & configurable silence debounce state
  private committedBuffer = '';
  private latestLiveText = '';
  private silenceTimer: number | null = null;
  private silenceDelayMs = 1800;
  private watchdogTimer: number | null = null;
  private visibilityHandler: (() => void) | null = null;

  private callbacks: VoiceCallbacks;
  private customVoiceName: string = '';
  private speechRate: number | undefined = undefined;
  private speechPitch: number | undefined = undefined;

  constructor(callbacks: VoiceCallbacks) {
    this.callbacks = callbacks;
    void resolveConsistentMaleVoice();
    this.initNativeRecognition();
    this.bindUserGestureAudioUnlock();
    this.startWatchdogAndVisibility();
  }

  private bindUserGestureAudioUnlock() {
    if (typeof window === 'undefined') return;
    const unlock = () => {
      if (this.audioCtx && this.audioCtx.state === 'suspended') {
        this.audioCtx.resume().catch(() => {});
      }
    };
    window.addEventListener('pointerdown', unlock, { passive: true });
    window.addEventListener('keydown', unlock, { passive: true });
  }

  private startWatchdogAndVisibility() {
    if (typeof window === 'undefined') return;

    this.watchdogTimer = window.setInterval(() => {
      if (
        this.isAwakeCapturing &&
        !this.isSpeaking &&
        !this.isEngineCurrentlyRunning &&
        this.activeEngine !== 'halted'
      ) {
        this.startActiveSttEngine();
      }
    }, 4000);

    this.visibilityHandler = () => {
      if (
        document.visibilityState === 'visible' &&
        this.isAwakeCapturing &&
        !this.isSpeaking &&
        !this.isEngineCurrentlyRunning &&
        this.activeEngine !== 'halted'
      ) {
        this.startActiveSttEngine();
      }
    };
    document.addEventListener('visibilitychange', this.visibilityHandler);
  }

  private initNativeRecognition() {
    if (typeof window === 'undefined') return;
    const SpeechRec =
      (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;

    if (!SpeechRec) {
      void this.switchToMoonshine('SpeechRecognition API unavailable');
      return;
    }

    const rec = new SpeechRec();
    rec.continuous = true;
    rec.interimResults = true;
    rec.lang = 'en-US';

    rec.onspeechstart = () => {
      if (this.activeEngine !== 'native') return;
      this.hasEverSucceededNative = true;
      this.isEngineCurrentlyRunning = true;
    };

    rec.onstart = () => {
      if (this.activeEngine !== 'native') return;
      this.isEngineCurrentlyRunning = true;
    };

    rec.onresult = (event: any) => {
      if (this.activeEngine !== 'native') return;
      this.hasEverSucceededNative = true;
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

      if (finalChunk.trim() && this.committedBuffer) {
        // Commit immediately on isFinal without waiting for Chrome's extra lag
        this.commitCapturedCommand();
      } else if (fullLive) {
        this.resetSilenceTimer();
      }
    };

    rec.onend = () => {
      if (this.activeEngine !== 'native') return;
      this.isEngineCurrentlyRunning = false;
      if (this.isAwakeCapturing && !this.isSpeaking) {
        window.setTimeout(() => {
          if (this.activeEngine !== 'native' || !this.isAwakeCapturing || this.isSpeaking) {
            return;
          }
          try {
            rec.start();
          } catch {
            // Ignore InvalidStateError
          }
        }, 150);
      } else {
        this.emitState();
      }
    };

    rec.onerror = (e: any) => {
      if (this.activeEngine !== 'native') return;
      const errCode = String(e?.error || '');
      if (errCode === 'no-speech' || errCode === 'aborted') return;

      const isHardFail =
        errCode === 'service-not-allowed' ||
        errCode === 'language-not-supported' ||
        (errCode === 'network' &&
          typeof navigator !== 'undefined' &&
          navigator.onLine === true &&
          !this.hasEverSucceededNative);

      if (isHardFail) {
        void this.switchToMoonshine(`native error: ${errCode}`);
      }
    };

    this.recognition = rec;
  }

  private async switchToMoonshine(reason: string) {
    if (this.activeEngine !== 'native') return;
    console.info('[ZEN Voice] Failing over to Moonshine WASM STT:', reason);

    // Tear down native engine completely so both engines can never run simultaneously
    if (this.recognition) {
      this.recognition.onspeechstart = null;
      this.recognition.onstart = null;
      this.recognition.onresult = null;
      this.recognition.onerror = null;
      this.recognition.onend = null;
      try {
        this.recognition.abort();
      } catch {
        // Ignore
      }
      this.recognition = null;
    }

    this.activeEngine = 'moonshine';
    this.isEngineCurrentlyRunning = false;

    if (this.isAwakeCapturing && !this.isSpeaking) {
      await this.ensureMoonshineStarted();
    }
  }

  private async ensureMoonshineStarted() {
    if (this.activeEngine !== 'moonshine' || this.moonshineLoading) return;
    if (this.sttWorker && this.sttAudioCtx) {
      if (this.sttAudioCtx.state === 'suspended') {
        await this.sttAudioCtx.resume().catch(() => {});
      }
      this.isEngineCurrentlyRunning = true;
      return;
    }

    this.moonshineLoading = true;
    try {
      const worker = new Worker(new URL('../workers/sttWorker.ts', import.meta.url), {
        type: 'module',
      });
      this.sttWorker = worker;

      worker.onmessage = (event: MessageEvent) => {
        if (this.activeEngine !== 'moonshine') return;
        const msg = event.data;
        if (msg?.type === 'result' && typeof msg.text === 'string') {
          const text = msg.text.trim();
          if (!text || this.isSpeaking || !this.isAwakeCapturing) return;
          this.committedBuffer = [this.committedBuffer, text].filter(Boolean).join(' ').trim();
          this.latestLiveText = this.committedBuffer;
          this.callbacks.onTranscriptUpdate(this.committedBuffer);
          this.commitCapturedCommand();
        }
      };

      worker.postMessage({ type: 'load' });

      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { channelCount: 1, sampleRate: 16000 },
      });
      if (this.activeEngine !== 'moonshine') {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }

      const ctx = new AudioContext({ sampleRate: 16000 });
      const source = ctx.createMediaStreamSource(stream);
      const processor = ctx.createScriptProcessor(4096, 1, 1);
      let reqCounter = 0;

      processor.onaudioprocess = (e) => {
        if (this.activeEngine !== 'moonshine' || this.isSpeaking || !this.isAwakeCapturing) return;
        const input = e.inputBuffer.getChannelData(0);
        let rms = 0;
        for (let i = 0; i < input.length; i++) rms += input[i] * input[i];
        rms = Math.sqrt(rms / input.length);

        if (rms > 0.015) {
          this.sttPcmBuffer.push(new Float32Array(input));
        } else if (this.sttPcmBuffer.length > 0) {
          const totalLen = this.sttPcmBuffer.reduce((sum, arr) => sum + arr.length, 0);
          if (totalLen >= 4800) {
            const merged = new Float32Array(totalLen);
            let offset = 0;
            for (const chunk of this.sttPcmBuffer) {
              merged.set(chunk, offset);
              offset += chunk.length;
            }
            reqCounter += 1;
            worker.postMessage({ type: 'transcribe', id: reqCounter, audio: merged }, [merged.buffer]);
          }
          this.sttPcmBuffer = [];
        }
      };

      source.connect(processor);
      processor.connect(ctx.destination);
      this.sttStream = stream;
      this.sttAudioCtx = ctx;
      this.sttProcessor = processor;
      this.isEngineCurrentlyRunning = true;
    } catch (err) {
      console.warn('[ZEN Voice] Failed to initialize Moonshine ONNX worker:', err);
      this.activeEngine = 'halted';
      this.isEngineCurrentlyRunning = false;
    } finally {
      this.moonshineLoading = false;
    }
  }

  private startActiveSttEngine() {
    if (this.isSpeaking || !this.isAwakeCapturing) return;
    if (this.activeEngine === 'native' && this.recognition) {
      try {
        this.recognition.start();
        this.isEngineCurrentlyRunning = true;
      } catch {
        // Ignore InvalidStateError if already started
      }
    } else if (this.activeEngine === 'moonshine') {
      void this.ensureMoonshineStarted();
    }
  }

  private stopActiveSttEngine() {
    if (this.activeEngine === 'native' && this.recognition) {
      try {
        this.recognition.abort();
      } catch {
        // Ignore
      }
    } else if (this.activeEngine === 'moonshine') {
      if (this.sttAudioCtx && this.sttAudioCtx.state === 'running') {
        void this.sttAudioCtx.suspend().catch(() => {});
      }
      if (this.moonshineMic) {
        try {
          this.moonshineMic.mute(true);
          void this.moonshineMic.stop();
        } catch {
          // Ignore
        }
      }
    }
    this.isEngineCurrentlyRunning = false;
  }

  // Starts exclusive, off-main-thread AudioWorklet double-clap listener
  private async startDoubleClapListener() {
    if (this.micStream && this.audioCtx) {
      if (this.audioCtx.state === 'suspended') {
        await this.audioCtx.resume().catch(() => {});
      }
      return;
    }

    try {
      this.stopActiveSttEngine();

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
      this.audioCtx.close().catch(() => {});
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
    this.startActiveSttEngine();
    this.emitState();
    this.resetSilenceTimer(2400); // Initial grace window before user starts speaking
  }

  private resetSilenceTimer(delayMs = this.silenceDelayMs) {
    if (this.silenceTimer) window.clearTimeout(this.silenceTimer);
    this.silenceTimer = window.setTimeout(() => {
      this.commitCapturedCommand();
    }, delayMs);
  }

  private commitCapturedCommand() {
    if (this.silenceTimer) {
      window.clearTimeout(this.silenceTimer);
      this.silenceTimer = null;
    }

    const command = (this.committedBuffer || this.latestLiveText).trim();
    this.committedBuffer = '';
    this.latestLiveText = '';
    this.isAwakeCapturing = false;
    this.callbacks.onTranscriptUpdate('');

    this.stopActiveSttEngine();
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
  }

  public async armWakeMode(enable: boolean) {
    this.isWakeArmed = enable;
    if (!enable) {
      this.isAwakeCapturing = false;
      this.committedBuffer = '';
      this.latestLiveText = '';
      if (this.silenceTimer) window.clearTimeout(this.silenceTimer);
      this.stopActiveSttEngine();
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

  public updateVoiceSettings(opts: {
    voiceName?: string;
    rate?: number;
    pitch?: number;
    silenceTimeoutMs?: number;
  }) {
    if (typeof opts.voiceName === 'string') {
      this.customVoiceName = opts.voiceName;
    }
    if (typeof opts.rate === 'number' && Number.isFinite(opts.rate)) {
      this.speechRate = Math.min(2, Math.max(0.5, opts.rate));
    }
    if (typeof opts.pitch === 'number' && Number.isFinite(opts.pitch)) {
      this.speechPitch = Math.min(2, Math.max(0.5, opts.pitch));
    }
    if (typeof opts.silenceTimeoutMs === 'number' && Number.isFinite(opts.silenceTimeoutMs)) {
      this.silenceDelayMs = Math.min(5000, Math.max(600, opts.silenceTimeoutMs));
    }
  }

  public speak(text: string, muted = false, reopenFollowUp = true) {
    if (typeof window === 'undefined') return;
    this.stopSpeaking();

    const clean = text.replace(/[*#_`~]/g, '').trim();

    if (muted || !clean) {
      if (reopenFollowUp && this.isWakeArmed) {
        window.setTimeout(() => {
          if (this.isWakeArmed && !this.isSpeaking) this.wakeForCommand();
        }, 150);
      }
      return;
    }

    speakWithZenVoice(clean, {
      voiceName: this.customVoiceName,
      rate: this.speechRate,
      pitch: this.speechPitch,
      muted: false,
      onStart: () => {
        this.isSpeaking = true;
        this.stopActiveSttEngine();
        this.emitState();
      },
      onEnd: () => {
        this.isSpeaking = false;
        if (reopenFollowUp && this.isWakeArmed) {
          // 150ms echo-prevention cooldown before re-arming mic
          window.setTimeout(() => {
            if (this.isWakeArmed && !this.isSpeaking) {
              this.wakeForCommand();
            } else {
              this.emitState();
            }
          }, 150);
        } else {
          this.emitState();
        }
      },
    });
  }

  public stopSpeaking() {
    cancelZenSpeech();
    this.isSpeaking = false;
  }

  public dispose() {
    if (this.watchdogTimer) {
      window.clearInterval(this.watchdogTimer);
      this.watchdogTimer = null;
    }
    if (this.visibilityHandler && typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', this.visibilityHandler);
      this.visibilityHandler = null;
    }
    void this.armWakeMode(false);
    this.stopSpeaking();
    this.moonshineMic?.close();
    this.moonshineMic = null;
    this.sttProcessor?.disconnect();
    this.sttProcessor = null;
    this.sttStream?.getTracks().forEach((t) => t.stop());
    this.sttStream = null;
    void this.sttAudioCtx?.close().catch(() => {});
    this.sttAudioCtx = null;
    this.sttWorker?.terminate();
    this.sttWorker = null;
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
