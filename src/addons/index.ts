import type { AddonModule } from '../main/addons/api';
import { contextWindow } from './context-window';
import { lookup } from './lookup';
import { lorebook } from './lorebook';
import { summaries } from './summaries';

// Base addons shipped with the app, in registration order.
export const ADDONS: AddonModule[] = [contextWindow, summaries, lorebook, lookup];
