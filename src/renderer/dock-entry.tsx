import React from 'react';
import { createRoot } from 'react-dom/client';
import './styles/tokens.css';
import './styles/floating.css';
import { DockApp } from './windows/DockApp';

createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <DockApp />
  </React.StrictMode>
);
