import React from 'react';
import { createRoot } from 'react-dom/client';
import './styles/tokens.css';
import './styles/floating.css';
import { IslandApp } from './windows/IslandApp';

createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <IslandApp />
  </React.StrictMode>
);
