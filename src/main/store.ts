import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { app } from 'electron';
import type {
  ChatMessage,
  CommandBarState,
  Conversation,
  ConversationSummary,
  IslandStatus,
  MessageBlock,
  StoredSettings,
  StreamEventPayload,
  VoiceState,
} from '../shared/types';
import { uid } from '../shared/utils';
import { DEFAULT_STORED_SETTINGS, DEFAULT_VOICE_PREFERENCES, toPublicSettings } from './config';

interface ConversationRow {
  id: string;
  title: string;
  created_at: number;
  updated_at: number;
  unread: number;
}

interface MessageRow {
  id: string;
  conversation_id: string;
  role: 'user' | 'assistant';
  blocks_json: string;
  status: ChatMessage['status'];
  source: 'main' | 'command_bar' | null;
  created_at: number;
  completed_at: number | null;
}

const INITIAL_COMMAND_BAR_STATE: CommandBarState = {
  phase: 'idle',
  conversationId: null,
  prompt: '',
  stageText: '',
  startedAt: null,
  endedAt: null,
  cardCount: 0,
};

const INITIAL_VOICE_STATE: VoiceState = {
  phase: 'disabled',
  enabled: DEFAULT_VOICE_PREFERENCES.enabled,
  modelReady: false,
  partialText: '',
  finalText: '',
  confirmEndsAt: null,
  confirmDurationMs: DEFAULT_VOICE_PREFERENCES.confirmDelayMs,
  wakeWordLabel: DEFAULT_VOICE_PREFERENCES.wakeWords,
};

function summarizeMessageText(conv: Conversation): string {
  const last =
    [...conv.messages].reverse().find((m) => m.role === 'assistant') ?? conv.messages.at(-1);
  if (!last) return '';
  for (const block of last.blocks) {
    if (block.type === 'text' && block.text.trim()) {
      return block.text.replace(/\s+/g, ' ').trim().slice(0, 52);
    }
    if (block.type === 'card') {
      return `[卡片] ${block.card.title || block.card.cardType}`;
    }
    if (block.type === 'image') {
      return '[图片]';
    }
    if (block.type === 'error') {
      return `⚠ ${block.message.slice(0, 40)}`;
    }
  }
  return last.status === 'streaming' ? '生成中…' : '';
}

function getLastError(conv: Conversation): string | undefined {
  const last = conv.messages.at(-1);
  if (!last || last.status !== 'error') return undefined;
  const err = [...last.blocks].reverse().find((b) => b.type === 'error');
  return err?.type === 'error' ? err.message : '请求失败';
}

export class AppStore {
  private readonly db: DatabaseSync;
  private conversations: Map<string, Conversation> = new Map();
  private activeConversationId: string | null = null;
  private settings: StoredSettings = structuredClone(DEFAULT_STORED_SETTINGS);
  private runningIds: Set<string> = new Set();
  private commandBar: CommandBarState = { ...INITIAL_COMMAND_BAR_STATE };
  private voice: VoiceState = { ...INITIAL_VOICE_STATE };
  private islandExpanded = false;
  private dirtyConvIds: Set<string> = new Set();
  private saveTimer: NodeJS.Timeout | null = null;
  private listener: ((event: StreamEventPayload) => void) | null = null;

  constructor() {
    const dbPath = join(app.getPath('userData'), 'llai.db');
    mkdirSync(dirname(dbPath), { recursive: true });
    this.db = new DatabaseSync(dbPath);
    this.initSchema();
    this.load();
  }

  private initSchema(): void {
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA foreign_keys = ON;

      CREATE TABLE IF NOT EXISTS settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS conversations (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        unread INTEGER NOT NULL DEFAULT 0
      );

      CREATE TABLE IF NOT EXISTS messages (
        id TEXT PRIMARY KEY,
        conversation_id TEXT NOT NULL,
        role TEXT NOT NULL,
        blocks_json TEXT NOT NULL,
        status TEXT NOT NULL,
        source TEXT,
        created_at INTEGER NOT NULL,
        completed_at INTEGER,
        FOREIGN KEY (conversation_id) REFERENCES conversations(id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_messages_conv_created
        ON messages (conversation_id, created_at);
    `);
  }

  private getSetting(key: string): string | undefined {
    const row = this.db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as
      | { value: string }
      | undefined;
    return row?.value;
  }

  private setSetting(key: string, value: string | undefined): void {
    if (value === undefined) {
      this.db.prepare('DELETE FROM settings WHERE key = ?').run(key);
    } else {
      this.db
        .prepare(
          'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
        )
        .run(key, value);
    }
  }

  private load(): void {
    // Clean any empty conversations left over from crashes
    this.db.exec(`
      DELETE FROM conversations
      WHERE id NOT IN (SELECT DISTINCT conversation_id FROM messages);
    `);

    const baseUrl = this.getSetting('base_url') ?? '';
    const model = this.getSetting('model') ?? '';
    const apiKeyEncrypted = this.getSetting('api_key_encrypted');
    const poesessidEncrypted = this.getSetting('poesessid_encrypted');
    const defaultLeague =
      this.getSetting('default_league') ?? DEFAULT_STORED_SETTINGS.defaultLeague;
    const islandOffsetRaw = this.getSetting('island_offset_x');
    const islandVisibleRaw = this.getSetting('island_visible');
    const voiceRaw = this.getSetting('voice_prefs_json');
    let parsedVoice: Partial<StoredSettings['voice']> = {};
    if (voiceRaw) {
      try {
        const obj = JSON.parse(voiceRaw);
        if (obj && typeof obj === 'object') parsedVoice = obj as Partial<StoredSettings['voice']>;
      } catch {
        parsedVoice = {};
      }
    }

    this.settings = {
      baseUrl,
      model,
      apiKeyEncrypted,
      poesessidEncrypted,
      defaultLeague,
      island: {
        offsetXRatio: islandOffsetRaw
          ? Math.min(0.88, Math.max(0.12, Number(islandOffsetRaw)))
          : 0.5,
        visible: islandVisibleRaw === 'false' ? false : true,
      },
      voice: {
        ...DEFAULT_VOICE_PREFERENCES,
        ...parsedVoice,
      },
    };
    this.voice = {
      ...INITIAL_VOICE_STATE,
      enabled: this.settings.voice.enabled,
      confirmDurationMs: this.settings.voice.confirmDelayMs,
      wakeWordLabel: this.settings.voice.wakeWords,
    };

    const convRows = this.db
      .prepare('SELECT id, title, created_at, updated_at, unread FROM conversations ORDER BY updated_at DESC')
      .all() as unknown as ConversationRow[];

    const msgStmt = this.db.prepare(
      'SELECT id, conversation_id, role, blocks_json, status, source, created_at, completed_at FROM messages WHERE conversation_id = ? ORDER BY created_at ASC'
    );

    const fixMsgStmt = this.db.prepare(
      'UPDATE messages SET blocks_json = ?, status = ? WHERE id = ?'
    );

    for (const row of convRows) {
      const msgRows = msgStmt.all(row.id) as unknown as MessageRow[];
      const messages: ChatMessage[] = msgRows.map((m) => {
        let blocks: MessageBlock[] = [];
        try {
          blocks = JSON.parse(m.blocks_json) as MessageBlock[];
        } catch {
          blocks = [];
        }
        let dirty = false;
        let status = m.status;
        if (status === 'streaming') {
          status = 'aborted';
          dirty = true;
        }
        for (const blk of blocks) {
          if (blk.type === 'text' && blk.status === 'streaming') {
            blk.status = 'success';
            dirty = true;
          } else if (blk.type === 'reasoning' && blk.status === 'streaming') {
            blk.status = 'success';
            dirty = true;
          } else if (blk.type === 'tool_call' && blk.status === 'running') {
            blk.status = 'cancelled';
            dirty = true;
          }
        }
        if (dirty) {
          fixMsgStmt.run(JSON.stringify(blocks), status, m.id);
        }
        return {
          id: m.id,
          role: m.role,
          blocks,
          status,
          source: m.source ?? undefined,
          createdAt: m.created_at,
          completedAt: m.completed_at ?? undefined,
        };
      });

      this.conversations.set(row.id, {
        id: row.id,
        title: row.title,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
        unread: Boolean(row.unread),
        messages,
      });
    }

    // Open in clean new-chat draft state when no valid saved active conversation exists
    const savedActive = this.getSetting('active_conversation_id');
    this.activeConversationId =
      savedActive && this.conversations.has(savedActive) ? savedActive : null;
  }

  public setEventListener(fn: (event: StreamEventPayload) => void): void {
    this.listener = fn;
  }

  private emit(event: StreamEventPayload): void {
    this.listener?.(event);
  }

  private persistConversation(conv: Conversation): void {
    this.db
      .prepare(
        `INSERT INTO conversations (id, title, created_at, updated_at, unread)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           title = excluded.title,
           updated_at = excluded.updated_at,
           unread = excluded.unread`
      )
      .run(conv.id, conv.title, conv.createdAt, conv.updatedAt, conv.unread ? 1 : 0);

    const upsertMsg = this.db.prepare(
      `INSERT INTO messages (id, conversation_id, role, blocks_json, status, source, created_at, completed_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         blocks_json = excluded.blocks_json,
         status = excluded.status,
         source = excluded.source,
         completed_at = excluded.completed_at`
    );

    const existingIds = new Set(
      (
        this.db
          .prepare('SELECT id FROM messages WHERE conversation_id = ?')
          .all(conv.id) as Array<{ id: string }>
      ).map((r) => r.id)
    );
    const keepIds = new Set(conv.messages.map((m) => m.id));

    for (const oldId of existingIds) {
      if (!keepIds.has(oldId)) {
        this.db.prepare('DELETE FROM messages WHERE id = ?').run(oldId);
      }
    }

    for (const msg of conv.messages) {
      upsertMsg.run(
        msg.id,
        conv.id,
        msg.role,
        JSON.stringify(msg.blocks),
        msg.status,
        msg.source ?? null,
        msg.createdAt,
        msg.completedAt ?? null
      );
    }
  }

  public flushSave(): void {
    if (this.saveTimer) {
      clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
    if (this.dirtyConvIds.size === 0) return;

    const ids = Array.from(this.dirtyConvIds);
    this.dirtyConvIds.clear();

    try {
      this.db.exec('BEGIN');
      for (const id of ids) {
        const conv = this.conversations.get(id);
        if (conv) this.persistConversation(conv);
      }
      this.db.exec('COMMIT');
    } catch (err) {
      try {
        this.db.exec('ROLLBACK');
      } catch {
        // ignore rollback error
      }
      console.error('[sqlite] flushSave failed:', err);
    }
  }

  private scheduleSave(id: string): void {
    this.dirtyConvIds.add(id);
    if (this.saveTimer) return;
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      this.flushSave();
    }, 300);
  }

  public close(): void {
    this.flushSave();
    try {
      this.db.close();
    } catch {
      // ignore close error
    }
  }

  public getSettings(): StoredSettings {
    return this.settings;
  }

  public setSettings(next: StoredSettings): void {
    this.settings = next;
    try {
      this.db.exec('BEGIN');
      this.setSetting('base_url', next.baseUrl || '');
      this.setSetting('model', next.model || '');
      this.setSetting('api_key_encrypted', next.apiKeyEncrypted);
      this.setSetting('poesessid_encrypted', next.poesessidEncrypted);
      this.setSetting('default_league', next.defaultLeague || DEFAULT_STORED_SETTINGS.defaultLeague);
      this.setSetting('island_offset_x', String(next.island.offsetXRatio));
      this.setSetting('island_visible', String(next.island.visible));
      this.setSetting('voice_prefs_json', JSON.stringify(next.voice));
      this.db.exec('COMMIT');
    } catch (err) {
      try {
        this.db.exec('ROLLBACK');
      } catch {
        // ignore
      }
      console.error('[sqlite] setSettings failed:', err);
    }
    this.emit({ type: 'settings_updated', settings: toPublicSettings(this.settings) });
    this.emit({ type: 'island_status_updated', status: this.getIslandStatus() });
  }

  public getCommandBarState(): CommandBarState {
    return { ...this.commandBar };
  }

  public setCommandBarState(patch: Partial<CommandBarState>): CommandBarState {
    this.commandBar = { ...this.commandBar, ...patch };
    this.emit({ type: 'command_bar_updated', state: this.getCommandBarState() });
    return this.getCommandBarState();
  }

  public resetCommandBar(): CommandBarState {
    this.commandBar = { ...INITIAL_COMMAND_BAR_STATE };
    this.emit({ type: 'command_bar_updated', state: this.getCommandBarState() });
    return this.getCommandBarState();
  }

  public setIslandExpanded(expanded: boolean): void {
    if (this.islandExpanded === expanded) return;
    this.islandExpanded = expanded;
    this.emit({ type: 'island_status_updated', status: this.getIslandStatus() });
  }

  public isIslandExpanded(): boolean {
    return this.islandExpanded;
  }

  public isCommandBarRunning(): boolean {
    return this.commandBar.phase === 'running';
  }

  public getVoiceState(): VoiceState {
    return { ...this.voice };
  }

  public setVoiceState(patch: Partial<VoiceState>): VoiceState {
    this.voice = { ...this.voice, ...patch };
    this.emit({ type: 'voice_updated', state: this.getVoiceState() });
    return this.getVoiceState();
  }

  public isVoiceActive(): boolean {
    return this.voice.phase === 'listening' || this.voice.phase === 'confirming';
  }

  public getIslandStatus(): IslandStatus {
    let unreadCount = 0;
    let hasError = false;
    for (const conv of this.conversations.values()) {
      if (conv.unread) {
        unreadCount += 1;
        if (getLastError(conv)) hasError = true;
      }
    }
    if (this.commandBar.phase === 'error') hasError = true;
    return {
      runningCount: this.runningIds.size,
      unreadCount,
      hasError,
      expanded: this.islandExpanded,
    };
  }

  public getSummaries(): ConversationSummary[] {
    return Array.from(this.conversations.values())
      .filter((c) => c.messages.length > 0)
      .map((c) => ({
        id: c.id,
        title: c.title,
        preview: summarizeMessageText(c),
        updatedAt: c.updatedAt,
        createdAt: c.createdAt,
        messageCount: c.messages.length,
        unread: c.unread,
        isRunning: this.runningIds.has(c.id),
        lastError: getLastError(c),
      }))
      .sort((a, b) => b.updatedAt - a.updatedAt);
  }

  public getConversation(id: string | null): Conversation | null {
    if (!id) return null;
    const conv = this.conversations.get(id);
    return conv ? structuredClone(conv) : null;
  }

  public getRawConversation(id: string): Conversation | undefined {
    return this.conversations.get(id);
  }

  public getActiveConversationId(): string | null {
    return this.activeConversationId;
  }

  /** Switches UI into the unsaved blank draft state without inserting a DB row. */
  public startDraft(): void {
    this.activeConversationId = null;
    this.setSetting('active_conversation_id', undefined);
    this.emit({ type: 'select_conversation', conversationId: null });
    this.emit({ type: 'focus_composer' });
  }

  /** Creates a real persisted conversation (called only when the first message is sent). */
  public createConversation(title: string, makeActive: boolean): Conversation {
    const now = Date.now();
    const conv: Conversation = {
      id: uid('conv'),
      title: title.trim() || '新对话',
      createdAt: now,
      updatedAt: now,
      unread: false,
      messages: [],
    };
    this.conversations.set(conv.id, conv);
    if (makeActive) {
      this.activeConversationId = conv.id;
      this.setSetting('active_conversation_id', conv.id);
    }
    this.dirtyConvIds.add(conv.id);
    return conv;
  }

  public selectConversation(id: string | null): Conversation | null {
    if (!id) {
      this.startDraft();
      return null;
    }
    const conv = this.conversations.get(id);
    if (!conv) return null;
    this.activeConversationId = id;
    this.setSetting('active_conversation_id', id);
    if (conv.unread) {
      conv.unread = false;
      this.dirtyConvIds.add(id);
      this.flushSave();
      this.emitList();
    }
    this.emit({ type: 'select_conversation', conversationId: id });
    return structuredClone(conv);
  }

  public markRead(id: string): void {
    const conv = this.conversations.get(id);
    if (!conv || !conv.unread) return;
    conv.unread = false;
    this.dirtyConvIds.add(id);
    this.flushSave();
    this.emitList();
  }

  public deleteConversation(id: string): void {
    if (!this.conversations.delete(id)) return;
    this.runningIds.delete(id);
    this.dirtyConvIds.delete(id);
    this.db.prepare('DELETE FROM conversations WHERE id = ?').run(id);
    if (this.activeConversationId === id) {
      this.activeConversationId = null;
      this.setSetting('active_conversation_id', undefined);
    }
    if (this.commandBar.conversationId === id) {
      this.resetCommandBar();
    }
    this.emitList();
  }

  public setRunning(id: string, running: boolean): void {
    const changed = running ? !this.runningIds.has(id) : this.runningIds.has(id);
    if (running) this.runningIds.add(id);
    else this.runningIds.delete(id);
    if (changed) {
      this.emitList();
    }
  }

  public isRunning(id: string): boolean {
    return this.runningIds.has(id);
  }

  public notifyConversationMutated(id: string, immediate = false): void {
    const conv = this.conversations.get(id);
    if (!conv) return;
    conv.updatedAt = Date.now();
    this.emit({ type: 'conversation_updated', conversation: structuredClone(conv) });
    if (immediate) {
      this.dirtyConvIds.add(id);
      this.flushSave();
      this.emitList();
    } else {
      this.scheduleSave(id);
    }
  }

  public emitList(): void {
    this.emit({
      type: 'conversations_updated',
      conversations: this.getSummaries(),
      islandStatus: this.getIslandStatus(),
    });
  }
}
