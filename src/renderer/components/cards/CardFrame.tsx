import React from 'react';

interface CardFrameProps {
  kicker: string;
  kickerIcon?: React.ReactNode;
  title?: string;
  subtitle?: string;
  headerRight?: React.ReactNode;
  children: React.ReactNode;
}

export const CardFrame: React.FC<CardFrameProps> = ({
  kicker,
  kickerIcon,
  title,
  subtitle,
  headerRight,
  children,
}) => {
  return (
    <div className="card-frame card-enter">
      {(title || subtitle || headerRight || kicker) && (
        <div className="card-frame-head">
          <div className="card-frame-title-wrap">
            {!title && (
              <div className="card-frame-kicker">
                {kickerIcon}
                <span>{kicker}</span>
              </div>
            )}
            {title && (
              <h4 className="card-frame-title" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <span style={{ color: 'var(--accent)', display: 'inline-flex' }}>{kickerIcon}</span>
                <span>{title}</span>
              </h4>
            )}
            {subtitle && <p className="card-frame-subtitle">{subtitle}</p>}
          </div>
          {headerRight && <div style={{ flexShrink: 0 }}>{headerRight}</div>}
        </div>
      )}
      <div className="card-frame-body">{children}</div>
    </div>
  );
};
