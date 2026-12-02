import type {
  AgentResponse,
  AuthResponse,
  AuthStatusResponse,
  CronBriefingResponse,
  StateSnapshot,
  TaskItem,
  TaskStatus,
} from '../types/jarvis';

async function parseResponse<T>(res: Response): Promise<T> {
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const message =
      typeof data?.error === 'string' && data.error
        ? data.error
        : `Request failed with status ${res.status}`;
    throw new Error(message);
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
