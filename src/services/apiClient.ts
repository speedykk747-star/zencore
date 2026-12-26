import { recordTelemetryEvent } from './telemetryStore';
import type {
  AgentResponse,
  AuthResponse,
  AuthStatusResponse,
  CallRoomSnapshot,
  CronBriefingResponse,
  FrontendSettings,
  StateSnapshot,
  SystemPromptResponse,
  TaskItem,
  TaskStatus,
} from '../types/zen';

async function parseResponse<T>(res: Response): Promise<T> {
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const message =
      typeof data?.error === 'string' && data.error
        ? data.error
        : `Request failed with status ${res.status}`;
    const err = new Error(message) as Error & { status?: number };
    err.status = res.status;
    throw err;
  }
  return data as T;
}

export async function fetchAuthStatus(): Promise<AuthStatusResponse> {
  const res = await fetch('/api/auth/status');
  return parseResponse<AuthStatusResponse>(res);
}

export async function setupInitialPasscode(passcode: string): Promise<AuthResponse> {
  const res = await fetch('/api/auth/setup', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ passcode }),
  });
  return parseResponse<AuthResponse>(res);
}

export async function authenticatePasscode(passcode: string): Promise<AuthResponse> {
  const res = await fetch('/api/auth', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ passcode }),
  });
  return parseResponse<AuthResponse>(res);
}

export async function logoutSession(token: string): Promise<void> {
  await fetch('/api/auth/logout', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
    },
  }).catch(() => undefined);
}

export async function fetchState(token: string): Promise<StateSnapshot> {
  const startedAt = performance.now();
  try {
    const res = await fetch('/api/state', {
      headers: {
        Authorization: `Bearer ${token}`,
      },
    });
    const data = await parseResponse<StateSnapshot>(res);
    recordTelemetryEvent({
      service: 'state',
      endpoint: '/api/state',
      engine: `Supabase (${data.meta?.storage || 'cloud'})`,
      httpStatus: res.status,
      status: 'OK 200',
      latencyMs: performance.now() - startedAt,
    });
    return data;
  } catch (err) {
    recordTelemetryEvent({
      service: 'state',
      endpoint: '/api/state',
      engine: 'Supabase',
      httpStatus: (err as Error & { status?: number })?.status ?? 'ERR',
      status: 'Error',
      latencyMs: performance.now() - startedAt,
      error: err instanceof Error ? err.message : 'State sync failed',
    });
    throw err;
  }
}

export async function sendAgentMessage(
  token: string,
  message: string,
  history: Array<{ role: 'user' | 'assistant'; content: string }>,
  signal?: AbortSignal,
): Promise<AgentResponse> {
  const startedAt = performance.now();
  try {
    const res = await fetch('/api/agent', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ message, history }),
      signal,
    });
    const data = await parseResponse<AgentResponse>(res);
    recordTelemetryEvent({
      service: 'brain',
      endpoint: '/api/agent',
      engine: data.brain || 'Gemini / Groq',
      httpStatus: res.status,
      status: 'OK 200',
      latencyMs: performance.now() - startedAt,
    });
    return data;
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      throw err;
    }
    recordTelemetryEvent({
      service: 'brain',
      endpoint: '/api/agent',
      engine: 'Gemini / Groq',
      httpStatus: (err as Error & { status?: number })?.status ?? 'ERR',
      status: 'Error',
      latencyMs: performance.now() - startedAt,
      error: err instanceof Error ? err.message : 'Agent request failed',
    });
    throw err;
  }
}

export async function triggerHudBriefing(token: string): Promise<CronBriefingResponse> {
  const res = await fetch('/api/briefing', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
  });
  return parseResponse<CronBriefingResponse>(res);
}

export async function triggerCronBriefing(cronSecret: string): Promise<CronBriefingResponse> {
  const res = await fetch('/api/cron/briefing', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-cron-secret': cronSecret,
    },
  });
  return parseResponse<CronBriefingResponse>(res);
}

export async function toggleTaskStatusApi(
  token: string,
  taskId: string,
  status: TaskStatus,
): Promise<{ task: TaskItem }> {
  const res = await fetch(`/api/tasks/${encodeURIComponent(taskId)}`, {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ status }),
  });
  return parseResponse<{ task: TaskItem }>(res);
}

export async function deleteTaskApi(token: string, taskId: string): Promise<void> {
  const res = await fetch(`/api/tasks/${encodeURIComponent(taskId)}`, {
    method: 'DELETE',
    headers: {
      Authorization: `Bearer ${token}`,
    },
  });
  await parseResponse<{ deleted: boolean }>(res);
}

export async function deleteMemoryApi(token: string, memoryId: string): Promise<void> {
  const res = await fetch(`/api/memories/${encodeURIComponent(memoryId)}`, {
    method: 'DELETE',
    headers: {
      Authorization: `Bearer ${token}`,
    },
  });
  await parseResponse<{ deleted: boolean }>(res);
}

export async function fetchSystemPrompt(token: string): Promise<SystemPromptResponse> {
  const res = await fetch('/api/settings/system-prompt', {
    headers: {
      Authorization: `Bearer ${token}`,
    },
  });
  return parseResponse<SystemPromptResponse>(res);
}

export async function saveSystemPromptApi(
  token: string,
  prompt: string,
): Promise<SystemPromptResponse> {
  const res = await fetch('/api/settings/system-prompt', {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ prompt }),
  });
  return parseResponse<SystemPromptResponse>(res);
}

export async function resetSystemPromptApi(token: string): Promise<SystemPromptResponse> {
  const res = await fetch('/api/settings/system-prompt', {
    method: 'DELETE',
    headers: {
      Authorization: `Bearer ${token}`,
    },
  });
  return parseResponse<SystemPromptResponse>(res);
}

export async function saveSettingsApi(
  token: string,
  settings: Partial<FrontendSettings>,
): Promise<{ settings: FrontendSettings }> {
  const res = await fetch('/api/settings', {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(settings),
  });
  return parseResponse<{ settings: FrontendSettings }>(res);
}

export async function fetchLatestCallRoom(
  token: string,
): Promise<{ call: CallRoomSnapshot | null }> {
  const startedAt = performance.now();
  try {
    const res = await fetch('/api/calls/latest', {
      headers: {
        Authorization: `Bearer ${token}`,
      },
    });
    const data = await parseResponse<{ call: CallRoomSnapshot | null }>(res);
    recordTelemetryEvent({
      service: 'state',
      endpoint: '/api/calls/latest',
      engine: 'Supabase · zen_call_rooms',
      httpStatus: res.status,
      status: 'OK 200',
      latencyMs: performance.now() - startedAt,
    });
    return data;
  } catch (err) {
    recordTelemetryEvent({
      service: 'state',
      endpoint: '/api/calls/latest',
      engine: 'Supabase · zen_call_rooms',
      httpStatus: (err as Error & { status?: number })?.status ?? 'ERR',
      status: 'Error',
      latencyMs: performance.now() - startedAt,
      error: err instanceof Error ? err.message : 'Calls poll failed',
    });
    throw err;
  }
}

export async function markGuestCallAnswered(roomId: string): Promise<void> {
  const res = await fetch(`/api/calls/${encodeURIComponent(roomId)}/answer`, {
    method: 'POST',
  });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(typeof data?.error === 'string' ? data.error : `Answer failed (${res.status})`);
  }
}

export async function testMacrodroidRingApi(
  token: string,
  webhookUrl?: string,
): Promise<{ ok: boolean; status: number }> {
  const res = await fetch('/api/reminders/test', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ webhookUrl }),
  });
  return parseResponse<{ ok: boolean; status: number }>(res);
}

export interface GuestCallRoomMeta {
  room_id: string;
  recipientName: string;
  purpose?: string;
  status: string;
  initialGreeting: string;
  messages: Array<{ role: string; content: string; timestamp?: string }>;
  expires_at: string | null;
}

export async function fetchGuestCallRoom(roomId: string): Promise<GuestCallRoomMeta> {
  const res = await fetch(`/api/calls/${encodeURIComponent(roomId)}`);
  const resData = await parseResponse<Record<string, any>>(res);
  const raw = resData?.room ?? resData?.data ?? resData;
  const messages = Array.isArray(raw?.messages) ? raw.messages : [];
  return {
    room_id: String(raw?.room_id ?? raw?.id ?? roomId),
    recipientName: String(raw?.recipientName ?? raw?.recipient_name ?? 'Guest'),
    purpose: typeof raw?.purpose === 'string' ? raw.purpose : '',
    status: String(raw?.status || 'ringing').toLowerCase(),
    initialGreeting: String(
      raw?.initialGreeting ??
        raw?.opening_message ??
        messages?.[0]?.content ??
        raw?.purpose ??
        'Incoming call from ZEN.',
    ),
    messages,
    expires_at: typeof raw?.expires_at === 'string' ? raw.expires_at : null,
  };
}

export async function sendGuestCallTurn(
  roomId: string,
  payload: { message?: string; endCall?: boolean },
): Promise<{ reply: string; ended: boolean }> {
  const res = await fetch(`/api/calls/${encodeURIComponent(roomId)}/turn`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return parseResponse<{ reply: string; ended: boolean }>(res);
}
