/// <reference types="vite/client" />

import type { SimpletavernApi } from './src/shared/types';
import type { UrlBarApi } from './src/shared/urlbar';

declare global {
  interface Window {
    simpletavern: SimpletavernApi;
    urlBar: UrlBarApi;
  }
}
