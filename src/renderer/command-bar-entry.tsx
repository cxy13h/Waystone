import React from 'react';
import { createRoot } from 'react-dom/client';
import './styles/tokens.css';
import './styles/floating.css';
import { CommandBarApp } from './windows/CommandBarApp';

createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <CommandBarApp />
  </React.StrictMode>
);
