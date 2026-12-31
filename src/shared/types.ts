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

export interface IslandPreferences {
  offsetXRatio: number;
  visible: boolean;
}

export interface VoicePreferences {
  enabled: boolean;
  wakeWords: string;
  keywordsThreshold: number;
  keywordsScore: number;
  silenceDurationMs: number;
  confirmDelayMs: number;
  hotwordsEnabled: boolean;
  hotwordsScore: number;
  deviceId: string;
}

export type VoicePhase =
  | 'disabled'
  | 'initializing'
  | 'standby'
  | 'listening'
  | 'confirming'
  | 'error';

export interface VoiceState {
  phase: VoicePhase;
  enabled: boolean;
  modelReady: boolean;
  partialText: string;
  finalText: string;
  confirmEndsAt: number | null;
  confirmDurationMs: number;
  wakeWordLabel: string;
  lastKeyword?: string;
  errorMessage?: string;
  source?: 'kws' | 'manual';
  hotwordCount?: number;
}

export interface StoredSettings {
  baseUrl: string;
  model: string;
  apiKeyEncrypted?: string;
  poesessidEncrypted?: string;
  defaultLeague: string;
  island: IslandPreferences;
  voice: VoicePreferences;
}

export interface PublicSettings {
  baseUrl: string;
  model: string;
  apiKeyMasked: string;
  apiKeyConfigured: boolean;
  poesessidMasked: string;
  poesessidConfigured: boolean;
  defaultLeague: string;
  island: IslandPreferences;
  voice: VoicePreferences;
}

export interface UpdateSettingsInput {
  baseUrl?: string;
  model?: string;
  apiKey?: string;
  clearApiKey?: boolean;
  poesessid?: string;
  clearPoesessid?: boolean;
  defaultLeague?: string;
  island?: Partial<IslandPreferences>;
  voice?: Partial<VoicePreferences>;
}

export interface TradeWhisperInput {
  token?: string;
  mode: 'hideout' | 'whisper';
  itemId?: string | null;
  queryId?: string | null;
}

export interface TradeWhisperResult {
  ok: boolean;
  mode: 'hideout' | 'whisper';
  token?: string;
  message: string;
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

export interface IslandStatus {
  runningCount: number;
  unreadCount: number;
  hasError: boolean;
  expanded: boolean;
}

export interface AppSnapshot {
  conversations: ConversationSummary[];
  activeConversationId: string | null;
  activeConversation: Conversation | null;
  settings: PublicSettings;
  commandBar: CommandBarState;
  islandStatus: IslandStatus;
  voice: VoiceState;
}

export type StreamEventPayload =
  | { type: 'conversations_updated'; conversations: ConversationSummary[]; islandStatus: IslandStatus }
  | { type: 'conversation_updated'; conversation: Conversation }
  | { type: 'command_bar_updated'; state: CommandBarState }
  | { type: 'island_status_updated'; status: IslandStatus }
  | { type: 'voice_updated'; state: VoiceState }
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
  submitCommandBar: (prompt: string, images?: ImageAttachmentInput[]) => Promise<{ conversationId: string }>;
  abortCommandBar: () => Promise<void>;
  resetCommandBar: () => Promise<void>;
  collapseIsland: () => Promise<void>;
  expandIsland: () => Promise<void>;
  setIslandTall: (tall: boolean) => void;
  openMainWithConversation: (conversationId?: string | null) => Promise<void>;
  toggleCommandBar: () => Promise<void>;
  openMainWindow: () => Promise<void>;
  dragIslandStart: () => void;
  dragIslandMove: (deltaX: number) => void;
  dragIslandEnd: () => void;
  showIslandMenu: () => void;
  windowControl: (action: 'minimize' | 'maximize' | 'close') => void;
  updateSettings: (patch: UpdateSettingsInput) => Promise<PublicSettings>;
  testConnection: (draft?: {
    baseUrl?: string;
    model?: string;
    apiKey?: string;
  }) => Promise<ConnectionTestResult>;
  tradeWhisper: (input: TradeWhisperInput) => Promise<TradeWhisperResult>;
  openLoginWindow: () => Promise<void>;
  logoutPoe: () => Promise<PublicSettings>;
  openExternalUrl: (url: string) => Promise<void>;
  sendVoiceAudio: (samples: Float32Array) => void;
  startVoiceListening: () => Promise<void>;
  cancelVoice: () => Promise<void>;
  confirmVoiceNow: () => Promise<void>;
  reportVoiceMicError: (message: string | null) => void;
  onEvent: (listener: (event: StreamEventPayload) => void) => () => void;
}
