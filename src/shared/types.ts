import type { NormalizedCard } from './card-schemas';

export type MessageRole = 'user' | 'assistant';

export interface TextBlock {
  id: string;
  type: 'text';
  text: string;
  status: 'streaming' | 'success';
}

export interface ImageBlock {
  id: string;
  type: 'image';
  dataUrl: string;
  mimeType: string;
  name?: string;
}

export interface ImageAttachmentInput {
  dataUrl: string;
  mimeType: string;
  name?: string;
}

export interface ReasoningBlock {
  id: string;
  type: 'reasoning';
  text: string;
  status: 'streaming' | 'success';
  startedAt: number;
  endedAt?: number;
}

export interface ToolCallBlock {
  id: string;
  type: 'tool_call';
  toolCallId: string;
  toolName: string;
  status: 'running' | 'success' | 'error' | 'cancelled';
  label: string;
  input?: unknown;
  output?: unknown;
  errorText?: string;
  startedAt: number;
  endedAt?: number;
}

export interface CardBlock {
  id: string;
  type: 'card';
  toolCallId?: string;
  card: NormalizedCard;
  createdAt: number;
}

export interface ErrorBlock {
  id: string;
  type: 'error';
  message: string;
  detail?: string;
}

export interface CancelledBlock {
  id: string;
  type: 'cancelled';
  message: string;
}

export type MessageBlock =
  | TextBlock
  | ImageBlock
  | ReasoningBlock
  | ToolCallBlock
  | CardBlock
  | ErrorBlock
  | CancelledBlock;

export interface ChatMessage {
  id: string;
  role: MessageRole;
  blocks: MessageBlock[];
  createdAt: number;
  completedAt?: number;
  source?: 'main' | 'command_bar';
  status: 'idle' | 'streaming' | 'done' | 'error' | 'aborted';
}

export interface ConversationSummary {
  id: string;
  title: string;
  preview: string;
  updatedAt: number;
  createdAt: number;
  messageCount: number;
  unread: boolean;
  isRunning: boolean;
  lastError?: string;
}

export interface Conversation {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  unread: boolean;
  messages: ChatMessage[];
}

export type DockSide = 'left' | 'right';

export interface DockPreferences {
  side: DockSide;
  offsetYRatio: number;
  visible: boolean;
}

export interface StoredSettings {
  baseUrl: string;
  model: string;
  apiKeyEncrypted?: string;
  dock: DockPreferences;
}

export interface PublicSettings {
  baseUrl: string;
  model: string;
  apiKeyMasked: string;
  apiKeyConfigured: boolean;
  dock: DockPreferences;
}

export interface UpdateSettingsInput {
  baseUrl?: string;
  model?: string;
  apiKey?: string;
  clearApiKey?: boolean;
  dock?: Partial<DockPreferences>;
}

export interface ConnectionTestResult {
  ok: boolean;
  latencyMs: number;
  message: string;
}

export type CommandBarPhase = 'idle' | 'running' | 'done' | 'error' | 'aborted';

export interface CommandBarState {
  phase: CommandBarPhase;
  conversationId: string | null;
  prompt: string;
  stageText: string;
  startedAt: number | null;
  endedAt: number | null;
  errorMessage?: string;
  cardCount: number;
}

export interface DockStatus {
  runningCount: number;
  unreadCount: number;
  hasError: boolean;
  side: DockSide;
  commandBarOpen: boolean;
}

export interface AppSnapshot {
  conversations: ConversationSummary[];
  activeConversationId: string | null;
  activeConversation: Conversation | null;
  settings: PublicSettings;
  commandBar: CommandBarState;
  dockStatus: DockStatus;
}

export type StreamEventPayload =
  | { type: 'conversations_updated'; conversations: ConversationSummary[]; dockStatus: DockStatus }
  | { type: 'conversation_updated'; conversation: Conversation }
  | { type: 'command_bar_updated'; state: CommandBarState }
  | { type: 'dock_status_updated'; status: DockStatus }
  | { type: 'settings_updated'; settings: PublicSettings }
  | { type: 'select_conversation'; conversationId: string | null }
  | { type: 'focus_composer'; prefill?: string };

export interface LlaiApi {
  getSnapshot: () => Promise<AppSnapshot>;
  getConversation: (conversationId: string) => Promise<Conversation | null>;
  newDraft: () => Promise<void>;
  selectConversation: (conversationId: string | null) => Promise<Conversation | null>;
  deleteConversation: (conversationId: string) => Promise<void>;
  sendMessage: (input: {
    conversationId: string | null;
    prompt: string;
    images?: ImageAttachmentInput[];
    source?: 'main' | 'command_bar';
  }) => Promise<{ conversationId: string; messageId: string }>;
  abortGeneration: (conversationId: string) => Promise<void>;
  retryLastTurn: (conversationId: string) => Promise<void>;
  toggleChecklistItem: (input: {
    conversationId: string;
    messageId: string;
    blockId: string;
    itemId: string;
  }) => Promise<void>;
  submitCommandBar: (prompt: string) => Promise<{ conversationId: string }>;
  abortCommandBar: () => Promise<void>;
  resetCommandBar: () => Promise<void>;
  hideCommandBar: () => Promise<void>;
  openMainWithConversation: (conversationId?: string | null) => Promise<void>;
  toggleCommandBar: () => Promise<void>;
  openMainWindow: () => Promise<void>;
  dragDockStart: () => void;
  dragDockMove: (deltaX: number, deltaY: number) => void;
  dragDockEnd: () => void;
  showWindowMenu: () => void;
  windowControl: (action: 'minimize' | 'maximize' | 'close') => void;
  updateSettings: (patch: UpdateSettingsInput) => Promise<PublicSettings>;
  testConnection: (draft?: {
    baseUrl?: string;
    model?: string;
    apiKey?: string;
  }) => Promise<ConnectionTestResult>;
  openExternalUrl: (url: string) => Promise<void>;
  onEvent: (listener: (event: StreamEventPayload) => void) => () => void;
}
