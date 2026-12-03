export type TaskPriority = 'high' | 'medium' | 'low';
export type TaskStatus = 'pending' | 'completed';
export type MemoryCategory = 'preferences' | 'work' | 'personal' | 'system' | 'general';
export type ViewMode = 'hud' | 'conversation';

export interface FrontendSettings {
  voiceName: string;
  speechRate: number;
  speechPitch: number;
  autoSpeak: boolean;
  wordRevealSpeedMs: number;
  defaultViewMode: ViewMode;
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

export interface AgentResponse {
  reply: string;
  tool_logs: ToolLog[];
  toolLogs?: ToolLog[];
  brain?: string;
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
