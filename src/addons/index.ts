import type { AddonModule } from '../main/addons/api';
import { contextWindow } from './context-window';
import { databank } from './databank';
import { embeddings } from './embeddings';
import { expressions } from './expressions';
import { lookup } from './lookup';
import { lorebook } from './lorebook';
import { memories } from './memories';
import { objective } from './objective';
import { recall } from './recall';
import { speech } from './speech';
import { summaries } from './summaries';
import { tools } from './tools';
import { translate } from './translate';
import { websearch } from './websearch';

// Base addons shipped with the app, in registration order.
export const ADDONS: AddonModule[] = [contextWindow, embeddings, summaries, memories, recall, databank, lorebook, lookup, speech, websearch, translate, objective, tools, expressions];
