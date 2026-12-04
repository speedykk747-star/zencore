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
  const res = await fetch('/api/state', {
    headers: {
      Authorization: `Bearer ${token}`,
    },
  });
  return parseResponse<StateSnapshot>(res);
}

export async function sendAgentMessage(
  token: string,
  message: string,
  history: Array<{ role: 'user' | 'assistant'; content: string }>,
): Promise<AgentResponse> {
  const res = await fetch('/api/agent', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ message, history }),
  });
  return parseResponse<AgentResponse>(res);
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
  const res = await fetch('/api/calls/latest', {
    headers: {
      Authorization: `Bearer ${token}`,
    },
  });
  return parseResponse<{ call: CallRoomSnapshot | null }>(res);
}

export async function markGuestCallAnswered(roomId: string): Promise<void> {
  await fetch(`/api/call/${encodeURIComponent(roomId)}/answer`, {
    method: 'POST',
  }).catch(() => undefined);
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
  recipientName: string;
  status: 'ringing' | 'active' | 'replied' | 'completed' | 'expired';
  initialGreeting: string;
}

export async function fetchGuestCallRoom(roomId: string): Promise<GuestCallRoomMeta> {
  const res = await fetch(`/api/call/${encodeURIComponent(roomId)}`);
  return parseResponse<GuestCallRoomMeta>(res);
}

export async function sendGuestCallTurn(
  roomId: string,
  payload: { message?: string; endCall?: boolean },
): Promise<{ reply: string; ended: boolean }> {
  const res = await fetch(`/api/call/${encodeURIComponent(roomId)}/turn`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return parseResponse<{ reply: string; ended: boolean }>(res);
}
