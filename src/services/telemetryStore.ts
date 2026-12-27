export type TelemetryServiceKey = 'brain' | 'stt' | 'tts' | 'state';
export type TelemetryStatus = 'Idle' | 'OK 200' | 'Fallback' | 'Error';

export interface ServiceMetric {
  key: TelemetryServiceKey;
  label: string;
  engine: string;
  endpoint: string;
  status: TelemetryStatus;
  lastLatencyMs: number | null;
  requests: number;
  fallbacks: number;
  lastError: string | null;
}

export interface TelemetryLogEntry {
  id: string;
  timestamp: string;
  service: TelemetryServiceKey;
  endpoint: string;
  engine: string;
  httpStatus: number | string;
  status: TelemetryStatus;
  latencyMs: number;
  error?: string;
}

export interface TelemetrySnapshot {
  services: Record<TelemetryServiceKey, ServiceMetric>;
  logs: TelemetryLogEntry[];
  piperColdLoadMs?: number | null;
}

const STORAGE_KEY = 'zen_telemetry_store';

function createDefaultServices(): Record<TelemetryServiceKey, ServiceMetric> {
  return {
    brain: {
      key: 'brain',
      label: 'Chat / Brain',
      engine: 'Gemini / Groq',
      endpoint: '/api/agent',
      status: 'Idle',
      lastLatencyMs: null,
      requests: 0,
      fallbacks: 0,
      lastError: null,
    },
    stt: {
      key: 'stt',
      label: 'STT',
      engine: 'Browser SpeechRecognition',
      endpoint: 'browser://SpeechRecognition',
      status: 'Idle',
      lastLatencyMs: null,
      requests: 0,
      fallbacks: 0,
      lastError: null,
    },
    tts: {
      key: 'tts',
      label: 'TTS',
      engine: 'Piper (WASM) · en_GB-northern_english_male-medium',
      endpoint: 'worker://piperWorker',
      status: 'Idle',
      lastLatencyMs: null,
      requests: 0,
      fallbacks: 0,
      lastError: null,
    },
    state: {
      key: 'state',
      label: 'Memory / State',
      engine: 'Supabase · zen_memory / zen_tasks',
      endpoint: '/api/state',
      status: 'Idle',
      lastLatencyMs: null,
      requests: 0,
      fallbacks: 0,
      lastError: null,
    },
  };
}

function loadInitialState(): TelemetrySnapshot {
  const defaults: TelemetrySnapshot = {
    services: createDefaultServices(),
    logs: [],
  };
  if (typeof window === 'undefined') return defaults;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<TelemetrySnapshot>;
    if (!parsed || typeof parsed !== 'object') return defaults;
    return {
      services: {
        ...defaults.services,
        ...(parsed.services || {}),
      },
      logs: Array.isArray(parsed.logs) ? parsed.logs.slice(0, 15) : [],
    };
  } catch {
    return defaults;
  }
}

let snapshot: TelemetrySnapshot = loadInitialState();
const listeners = new Set<(snap: TelemetrySnapshot) => void>();

function persistAndNotify() {
  try {
    if (typeof window !== 'undefined') {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(snapshot));
    }
  } catch {
    // Ignore storage quota errors
  }
  for (const fn of listeners) {
    fn(snapshot);
  }
}

export function getTelemetrySnapshot(): TelemetrySnapshot {
  return snapshot;
}

export function subscribeTelemetry(listener: (snap: TelemetrySnapshot) => void): () => void {
  listeners.add(listener);
  listener(snapshot);
  return () => {
    listeners.delete(listener);
  };
}

export function recordTelemetryEvent(entry: {
  service: TelemetryServiceKey;
  endpoint: string;
  engine: string;
  httpStatus: number | string;
  status: TelemetryStatus;
  latencyMs: number;
  error?: string;
}) {
  const prevMetric = snapshot.services[entry.service];
  const isFallback = entry.status === 'Fallback';

  const nextMetric: ServiceMetric = {
    ...prevMetric,
    engine: entry.engine,
    endpoint: entry.endpoint,
    status: entry.status,
    lastLatencyMs: Math.max(0, Math.round(entry.latencyMs)),
    requests: prevMetric.requests + 1,
    fallbacks: prevMetric.fallbacks + (isFallback ? 1 : 0),
    lastError: entry.error ?? (entry.status === 'OK 200' ? null : prevMetric.lastError),
  };

  const logItem: TelemetryLogEntry = {
    id: `tel_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    timestamp: new Date().toISOString(),
    service: entry.service,
    endpoint: entry.endpoint,
    engine: entry.engine,
    httpStatus: entry.httpStatus,
    status: entry.status,
    latencyMs: Math.max(0, Math.round(entry.latencyMs)),
    error: entry.error,
  };

  snapshot = {
    services: {
      ...snapshot.services,
      [entry.service]: nextMetric,
    },
    logs: [logItem, ...snapshot.logs].slice(0, 15),
  };

  persistAndNotify();
}

export function setActiveSttEngine(mode: 'browser' | 'moonshine' | 'gemini') {
  const prev = snapshot.services.stt;
  const mapping =
    mode === 'gemini'
      ? { engine: 'gemini-transcribe-1', endpoint: '/api/zen/stt' }
      : mode === 'moonshine'
        ? { engine: 'Moonshine-base ONNX', endpoint: 'worker://sttWorker' }
        : { engine: 'Browser SpeechRecognition', endpoint: 'browser://SpeechRecognition' };

  snapshot = {
    ...snapshot,
    services: {
      ...snapshot.services,
      stt: {
        ...prev,
        engine: mapping.engine,
        endpoint: mapping.endpoint,
      },
    },
  };
  persistAndNotify();
}

export function setPiperColdLoadMs(ms: number) {
  snapshot = {
    ...snapshot,
    piperColdLoadMs: Math.max(0, Math.round(ms)),
  };
  persistAndNotify();
}

export function clearTelemetry() {
  snapshot = {
    services: createDefaultServices(),
    logs: [],
    piperColdLoadMs: null,
  };
  persistAndNotify();
}
