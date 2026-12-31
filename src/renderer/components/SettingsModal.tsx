import React, { useEffect, useState } from 'react';
import { CheckCircle2, Eye, EyeOff, Loader2, LogIn, LogOut, Mic, X, XCircle } from 'lucide-react';
import type { ConnectionTestResult, PublicSettings, VoiceState } from '../../shared/types';

interface SettingsModalProps {
  settings: PublicSettings;
  voiceState: VoiceState | null;
  onClose: () => void;
  onUpdated: (settings: PublicSettings) => void;
}

type SettingsTab = 'general' | 'voice';

interface AudioDeviceOption {
  deviceId: string;
  label: string;
}

function getVoiceStatusBadge(voiceState: VoiceState | null, enabled: boolean): {
  label: string;
  color: string;
  dot: string;
} {
  if (!enabled || voiceState?.phase === 'disabled') {
    return { label: '已关闭', color: 'var(--text-muted)', dot: '#cbd5e1' };
  }
  switch (voiceState?.phase) {
    case 'initializing':
      return { label: '正在加载本地模型…', color: 'var(--accent)', dot: 'var(--accent)' };
    case 'standby':
      return { label: '待机监听中', color: '#15803d', dot: 'var(--success)' };
    case 'listening':
      return { label: '正在聆听…', color: 'var(--accent)', dot: 'var(--accent)' };
    case 'confirming':
      return { label: '等待确认发送…', color: '#15803d', dot: 'var(--success)' };
    case 'error':
      return {
        label: voiceState.errorMessage || '引擎异常',
        color: '#b45309',
        dot: 'var(--warning)',
      };
    default:
      return { label: '准备中…', color: 'var(--text-muted)', dot: '#cbd5e1' };
  }
}

export const SettingsModal: React.FC<SettingsModalProps> = ({
  settings,
  voiceState,
  onClose,
  onUpdated,
}) => {
  const [tab, setTab] = useState<SettingsTab>('general');

  const [baseUrl, setBaseUrl] = useState(settings.baseUrl);
  const [model, setModel] = useState(settings.model);
  const [apiKey, setApiKey] = useState('');
  const [showKey, setShowKey] = useState(false);
  const [defaultLeague, setDefaultLeague] = useState(settings.defaultLeague);

  const [voiceEnabled, setVoiceEnabled] = useState(settings.voice.enabled);
  const [wakeWords, setWakeWords] = useState(settings.voice.wakeWords);
  const [keywordsThreshold, setKeywordsThreshold] = useState(settings.voice.keywordsThreshold);
  const [silenceDurationMs, setSilenceDurationMs] = useState(settings.voice.silenceDurationMs);
  const [confirmDelayMs, setConfirmDelayMs] = useState(settings.voice.confirmDelayMs);
  const [hotwordsEnabled, setHotwordsEnabled] = useState(settings.voice.hotwordsEnabled);
  const [deviceId, setDeviceId] = useState(settings.voice.deviceId);
  const [micDevices, setMicDevices] = useState<AudioDeviceOption[]>([]);

  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<ConnectionTestResult | null>(null);

  useEffect(() => {
    if (tab !== 'voice' || !navigator.mediaDevices?.enumerateDevices) return;
    let cancelled = false;
    void navigator.mediaDevices
      .enumerateDevices()
      .then((devices) => {
        if (cancelled) return;
        const inputs = devices
          .filter((d) => d.kind === 'audioinput')
          .map((d, idx) => ({
            deviceId: d.deviceId,
            label: d.label || `麦克风 ${idx + 1}`,
          }));
        setMicDevices(inputs);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [tab]);

  const handleTest = async () => {
    setTesting(true);
    setTestResult(null);
    try {
      const res = await window.llai.testConnection({
        baseUrl: baseUrl.trim(),
        model: model.trim(),
        apiKey: apiKey.trim() || undefined,
      });
      setTestResult(res);
    } finally {
      setTesting(false);
    }
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      const updated = await window.llai.updateSettings({
        baseUrl: baseUrl.trim(),
        model: model.trim(),
        apiKey: apiKey.trim() ? apiKey.trim() : undefined,
        defaultLeague: defaultLeague.trim(),
        voice: {
          enabled: voiceEnabled,
          wakeWords: wakeWords.trim() || '你好卢门',
          keywordsThreshold,
          silenceDurationMs,
          confirmDelayMs,
          hotwordsEnabled,
          deviceId,
        },
      });
      onUpdated(updated);
      onClose();
    } finally {
      setSaving(false);
    }
  };

  const handleLogin = async () => {
    await window.llai.openLoginWindow();
  };

  const handleLogout = async () => {
    const updated = await window.llai.logoutPoe();
    onUpdated(updated);
  };

  const voiceBadge = getVoiceStatusBadge(voiceState, voiceEnabled);

  return (
    <div
      className="modal-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="modal-panel card-enter">
        <div className="modal-head">
          <div className="modal-tabs-wrap">
            <h3>设置</h3>
            <div className="modal-tabs" role="tablist">
              <button
                type="button"
                role="tab"
                aria-selected={tab === 'general'}
                className={`modal-tab ${tab === 'general' ? 'active' : ''}`}
                onClick={() => setTab('general')}
              >
                通用
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={tab === 'voice'}
                className={`modal-tab ${tab === 'voice' ? 'active' : ''}`}
                onClick={() => setTab('voice')}
              >
                <Mic size={12.5} />
                语音唤醒
              </button>
            </div>
          </div>
          <button type="button" className="icon-btn" onClick={onClose}>
            <X size={16} />
          </button>
        </div>

        <div className="modal-body">
          {tab === 'general' ? (
            <>
              <div className="field-group">
                <label className="field-label" htmlFor="cfg-base-url">
                  BASE_URL
                </label>
                <input
                  id="cfg-base-url"
                  className="field-input"
                  value={baseUrl}
                  onChange={(e) => setBaseUrl(e.target.value)}
                  placeholder="https://api.example.com/v1"
                />
              </div>

              <div className="field-group">
                <label className="field-label" htmlFor="cfg-model">
                  MODEL
                </label>
                <input
                  id="cfg-model"
                  className="field-input"
                  value={model}
                  onChange={(e) => setModel(e.target.value)}
                  placeholder="model-name"
                />
              </div>

              <div className="field-group">
                <label className="field-label" htmlFor="cfg-api-key">
                  API_KEY
                </label>
                <div className="field-input-wrap">
                  <input
                    id="cfg-api-key"
                    className="field-input has-action"
                    type={showKey ? 'text' : 'password'}
                    value={apiKey}
                    onChange={(e) => setApiKey(e.target.value)}
                    placeholder={settings.apiKeyConfigured ? settings.apiKeyMasked : 'sk-...'}
                  />
                  <button
                    type="button"
                    className="field-inline-btn"
                    onClick={() => setShowKey((v) => !v)}
                    tabIndex={-1}
                  >
                    {showKey ? <EyeOff size={14} /> : <Eye size={14} />}
                  </button>
                </div>
              </div>

              <div style={{ height: 1, background: 'var(--border-subtle)', margin: '2px 0' }} />

              <div className="field-group">
                <label className="field-label" htmlFor="cfg-league">
                  默认赛季
                </label>
                <input
                  id="cfg-league"
                  className="field-input"
                  value={defaultLeague}
                  onChange={(e) => setDefaultLeague(e.target.value)}
                  placeholder="瓦尔克拉斯征服者"
                />
              </div>

              <div className="field-group">
                <span className="field-label">市集账号</span>
                <div className="field-card-row">
                  <span
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 7,
                      fontSize: 12.5,
                      color: settings.poesessidConfigured ? '#15803d' : 'var(--text-muted)',
                      fontWeight: 500,
                    }}
                  >
                    <span
                      className="status-dot"
                      style={{
                        background: settings.poesessidConfigured ? 'var(--success)' : '#cbd5e1',
                      }}
                    />
                    {settings.poesessidConfigured ? '已登录' : '未登录'}
                  </span>

                  <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                    <button
                      type="button"
                      className="btn"
                      style={{ height: 28, padding: '0 10px', fontSize: 12 }}
                      onClick={() => void handleLogin()}
                    >
                      <LogIn size={12.5} />
                      {settings.poesessidConfigured ? '重新登录' : '登录'}
                    </button>
                    {settings.poesessidConfigured && (
                      <button
                        type="button"
                        className="btn btn-danger"
                        style={{ height: 28, padding: '0 10px', fontSize: 12 }}
                        onClick={() => void handleLogout()}
                      >
                        <LogOut size={12.5} />
                        退出
                      </button>
                    )}
                  </div>
                </div>
              </div>

              {testResult && (
                <div
                  className={`inline-banner ${testResult.ok ? '' : 'error'}`}
                  style={
                    testResult.ok
                      ? {
                          border: '1px solid rgba(22, 163, 74, 0.25)',
                          background: 'var(--success-soft)',
                          color: '#166534',
                        }
                      : undefined
                  }
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    {testResult.ok ? <CheckCircle2 size={14} /> : <XCircle size={14} />}
                    <span>{testResult.message}</span>
                  </div>
                </div>
              )}
            </>
          ) : (
            <>
              <div className="field-card-row">
                <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                  <span style={{ fontSize: 13, fontWeight: 550, color: 'var(--text-primary)' }}>
                    常驻语音唤醒
                  </span>
                  <span
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 6,
                      fontSize: 11.5,
                      color: voiceBadge.color,
                    }}
                  >
                    <span className="status-dot" style={{ background: voiceBadge.dot }} />
                    <span>{voiceBadge.label}</span>
                  </span>
                </div>

                <label className="switch">
                  <input
                    type="checkbox"
                    checked={voiceEnabled}
                    onChange={(e) => setVoiceEnabled(e.target.checked)}
                  />
                  <span className="switch-track" />
                </label>
              </div>

              <div className="field-group">
                <label className="field-label" htmlFor="cfg-wake-words">
                  唤醒词
                </label>
                <input
                  id="cfg-wake-words"
                  className="field-input"
                  value={wakeWords}
                  onChange={(e) => setWakeWords(e.target.value)}
                  placeholder="你好卢门, Hey Lumen"
                />
                <span className="field-hint">支持中文与英文，多个唤醒词用逗号分隔（唤醒时不抢游戏焦点）</span>
              </div>

              <div className="field-group">
                <label className="field-label" htmlFor="cfg-mic-device">
                  麦克风设备
                </label>
                <select
                  id="cfg-mic-device"
                  className="field-input"
                  value={deviceId}
                  onChange={(e) => setDeviceId(e.target.value)}
                >
                  <option value="">系统默认麦克风</option>
                  {micDevices.map((d) => (
                    <option key={d.deviceId} value={d.deviceId}>
                      {d.label}
                    </option>
                  ))}
                </select>
              </div>

              <div className="field-group">
                <div className="field-label-row">
                  <label className="field-label" htmlFor="cfg-kws-th">
                    唤醒灵敏度（阈值）
                  </label>
                  <span className="field-value-mono">{keywordsThreshold.toFixed(2)}</span>
                </div>
                <input
                  id="cfg-kws-th"
                  className="field-range"
                  type="range"
                  min={0.1}
                  max={0.7}
                  step={0.05}
                  value={keywordsThreshold}
                  onChange={(e) => setKeywordsThreshold(Number(e.target.value))}
                />
                <div className="field-range-labels">
                  <span>更灵敏（易误触）</span>
                  <span>更稳健</span>
                </div>
              </div>

              <div className="field-grid-2">
                <div className="field-group">
                  <label className="field-label" htmlFor="cfg-silence-ms">
                    停顿判停（ms）
                  </label>
                  <input
                    id="cfg-silence-ms"
                    className="field-input"
                    type="number"
                    min={500}
                    max={3500}
                    step={100}
                    value={silenceDurationMs}
                    onChange={(e) => setSilenceDurationMs(Number(e.target.value) || 1100)}
                  />
                </div>

                <div className="field-group">
                  <label className="field-label" htmlFor="cfg-confirm-ms">
                    发送倒计时（ms）
                  </label>
                  <input
                    id="cfg-confirm-ms"
                    className="field-input"
                    type="number"
                    min={0}
                    max={5000}
                    step={100}
                    value={confirmDelayMs}
                    onChange={(e) => setConfirmDelayMs(Math.max(0, Number(e.target.value) || 0))}
                  />
                </div>
              </div>

              <div className="field-card-row">
                <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                  <span style={{ fontSize: 12.5, fontWeight: 550, color: 'var(--text-primary)' }}>
                    PoE2 术语热词增强
                  </span>
                  <span className="field-hint">
                    提升猎首、神圣石、感电、锐眼等词识别率
                    {voiceState?.hotwordCount ? ` · 已加载 ${voiceState.hotwordCount} 条` : ''}
                  </span>
                </div>

                <label className="switch">
                  <input
                    type="checkbox"
                    checked={hotwordsEnabled}
                    onChange={(e) => setHotwordsEnabled(e.target.checked)}
                  />
                  <span className="switch-track" />
                </label>
              </div>
            </>
          )}
        </div>

        <div className="modal-foot">
          {tab === 'general' ? (
            <button type="button" className="btn" onClick={handleTest} disabled={testing}>
              {testing && <Loader2 size={13} className="spin-slow" />}
              测试连接
            </button>
          ) : (
            <span className="field-hint">保存后自动热更新语音引擎</span>
          )}

          <div style={{ display: 'flex', gap: 8 }}>
            <button type="button" className="btn" onClick={onClose}>
              取消
            </button>
            <button type="button" className="btn btn-primary" onClick={handleSave} disabled={saving}>
              保存
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
