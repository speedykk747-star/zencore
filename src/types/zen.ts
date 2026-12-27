export type TaskPriority = 'high' | 'medium' | 'low';
export type TaskStatus = 'pending' | 'completed';
export type MemoryCategory = 'preferences' | 'work' | 'personal' | 'system' | 'general';
export type ViewMode = 'hud' | 'conversation';
export type SttEngineMode = 'browser' | 'moonshine' | 'gemini';

export interface FrontendSettings {
  voiceName: string;
  speechRate: number;
  speechPitch: number;
  autoSpeak: boolean;
  wordRevealSpeedMs: number;
  defaultViewMode: ViewMode;
  silenceTimeoutMs: number;
  sttMode?: SttEngineMode;
  triggerWord?: string;
  macrodroidWebhookUrl?: string;
  reminderLeadSeconds?: number;
}

export interface TaskItem {
  id: string;
  title: string;
  priority: TaskPriority;
  due_date: string | null;
  status: TaskStatus;
  created_at: string;
}

export interface MemoryItem {
  id: string;
  category: MemoryCategory;
  fact: string;
  content?: string;
  importance?: number;
  created_at: string;
  locked?: boolean;
}

export interface StateStats {
  totalTasks: number;
  pendingTasks: number;
  completedTasks: number;
  highPriorityPending: number;
  totalMemories: number;
}

export interface StateSnapshot {
  tasks: TaskItem[];
  memories: MemoryItem[];
  settings?: Partial<FrontendSettings>;
  systemPrompt?: string;
  isCustomSystemPrompt?: boolean;
  defaultSystemPrompt?: string;
  stats: StateStats;
  meta: {
    storage: string;
    dbConfigured: boolean;
    syncedAt: string;
  };
}

export interface CallRoomMessage {
  role: 'assistant' | 'guest';
  content: string;
  timestamp: string;
}

export interface CallRoomSnapshot {
  id: string;
  room_id: string;
  recipientName: string;
  recipientEmail: string;
  purpose: string;
  status: 'ringing' | 'active' | 'replied' | 'completed' | 'expired';
  messages: CallRoomMessage[];
  summary: string | null;
  updatedAt: string | null;
}

export interface SystemPromptResponse {
  prompt: string;
  isCustom: boolean;
  defaultPrompt: string;
}

export interface ToolLog {
  id: string;
  tool: 'save_memory' | 'create_task' | 'get_briefing' | 'brain_router' | string;
  args: Record<string, unknown>;
  status: 'ok' | 'error';
  result: Record<string, unknown>;
  duration_ms?: number;
  durationMs?: number;
  timestamp: string;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  timestamp: string;
  tool_logs?: ToolLog[];
  brain?: string;
  source?: 'agent' | 'cron-briefing' | 'system';
}

export interface AuthStatusResponse {
  requiresSetup: boolean;
  envSecretConfigured: boolean;
  claimedFallbackActive: boolean;
  telemetry: {
    brain: string;
    storage: string;
  };
  appUrl?: string;
  realtime?: {
    supabaseUrl: string;
    supabaseAnonKey: string;
  } | null;
  tools: Array<{
    name: string;
    description: string;
  }>;
}

export interface AuthResponse {
  authenticated: boolean;
  token: string;
  expiresAt?: string;
  mode?: string;
}

export interface HudCommand {
  type: string;
  key?: string;
  value?: unknown;
  settings?: Partial<FrontendSettings>;
  payload?: unknown;
}

export interface AgentResponse {
  reply: string;
  tool_logs: ToolLog[];
  toolLogs?: ToolLog[];
  hudCommands?: HudCommand[];
  brain?: string;
  distilledMemories?: MemoryItem[];
  timestamp?: string;
  meta?: {
    brain: string;
    historyCount: number;
  };
}

export interface CronBriefingResponse {
  source: string;
  briefing: {
    generatedAt: string;
    pendingCount?: number;
    highPriorityCount?: number;
    memoryCount?: number;
    pendingTasks?: TaskItem[];
    recentMemories?: MemoryItem[];
    briefingText: string;
  };
  tool_log: ToolLog;
}
