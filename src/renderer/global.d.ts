/// <reference types="vite/client" />
import type { LlaiApi } from '../shared/types';

declare global {
  interface Window {
    llai: LlaiApi;
  }
}

export {};
