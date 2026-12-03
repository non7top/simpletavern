/// <reference types="vite/client" />

import type { SimpletavernApi } from './src/shared/types';

declare global {
  interface Window {
    simpletavern: SimpletavernApi;
  }
}
