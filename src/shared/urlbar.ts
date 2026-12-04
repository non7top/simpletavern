export interface NavState {
  url: string;
  loading: boolean;
}

export interface UrlBarApi {
  go: (input: string) => Promise<string | null>;
  getNavState: () => Promise<NavState>;
  onNavState: (callback: (state: NavState) => void) => () => void;
  onFocusUrl: (callback: () => void) => () => void;
}
