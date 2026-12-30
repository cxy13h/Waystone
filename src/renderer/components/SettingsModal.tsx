import React, { useState } from 'react';
import { CheckCircle2, Eye, EyeOff, Loader2, LogIn, LogOut, X, XCircle } from 'lucide-react';
import type { ConnectionTestResult, PublicSettings } from '../../shared/types';

interface SettingsModalProps {
  settings: PublicSettings;
  onClose: () => void;
  onUpdated: (settings: PublicSettings) => void;
}

export const SettingsModal: React.FC<SettingsModalProps> = ({
  settings,
  onClose,
  onUpdated,
}) => {
  const [baseUrl, setBaseUrl] = useState(settings.baseUrl);
  const [model, setModel] = useState(settings.model);
  const [apiKey, setApiKey] = useState('');
  const [showKey, setShowKey] = useState(false);
  const [defaultLeague, setDefaultLeague] = useState(settings.defaultLeague);

  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<ConnectionTestResult | null>(null);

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

  return (
    <div
      className="modal-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="modal-panel card-enter">
        <div className="modal-head">
          <h3>设置</h3>
          <button type="button" className="icon-btn" onClick={onClose}>
            <X size={16} />
          </button>
        </div>

        <div className="modal-body">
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
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 10,
                padding: '8px 11px',
                borderRadius: 9,
                border: '1px solid var(--border-subtle)',
                background: '#f9fafb',
              }}
            >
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
        </div>

        <div className="modal-foot">
          <button type="button" className="btn" onClick={handleTest} disabled={testing}>
            {testing && <Loader2 size={13} className="spin-slow" />}
            测试连接
          </button>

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
