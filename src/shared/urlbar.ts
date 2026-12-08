export interface NavState {
  url: string;
  loading: boolean;
}

// `file` is the newest capture, kept after Stop so the toolbar can still show where it went.
export interface CaptureState {
  active: boolean;
  count: number;
  file: string;
  error: string;
}

export interface UrlBarApi {
  go: (input: string) => Promise<string | null>;
  getNavState: () => Promise<NavState>;
  onNavState: (callback: (state: NavState) => void) => () => void;
  onFocusUrl: (callback: () => void) => () => void;
  toggleCapture: () => Promise<CaptureState>;
  getCaptureState: () => Promise<CaptureState>;
  openCapture: () => Promise<void>;
  onCaptureState: (callback: (state: CaptureState) => void) => () => void;
}
