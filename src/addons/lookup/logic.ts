import { DEFAULT_INSTRUCTION } from './defaults';

export interface Candidate {
  source: 'Wikipedia' | 'AniList';
  ref: string;
  title: string;
  detail: string;
  summary: string;
  triggers: string[];
  cover: string;
}

export interface SearchOutcome {
  results: Candidate[];
  errors: string[];
}

type Fetch = typeof fetch;

const TIMEOUT_MS = 10_000;
const PER_SOURCE = 5;
const WIKI = 'https://en.wikipedia.org/w/api.php';
const ANILIST = 'https://graphql.anilist.co';
const AGENT = 'simpletavern-lore-lookup';
const MIN_TRIGGER = 3;
const COVER_WIDTH = 400;
const MAX_COVER_BYTES = 600_000;
const MAX_TRIGGERS = 12;

const plain = (html: string) =>
  html
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<[^>]+>/g, '')
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();

export function cut(text: string, limit: number): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  if (flat.length <= limit) return flat;
  const head = flat.slice(0, limit);
  const sentence = head.lastIndexOf('. ');
  return sentence > limit / 2 ? head.slice(0, sentence + 1) : `${head.trimEnd()}...`;
}

// Short words would fire the entry on unrelated text, so they are left out.
export function suggestTriggers(...names: (string | undefined | null)[]): string[] {
  const seen = new Set<string>();
  const triggers: string[] = [];
  for (const name of names) {
    const trigger = (name ?? '').replace(/[*_`]/g, '').trim();
    if (trigger.length < MIN_TRIGGER || seen.has(trigger.toLowerCase())) continue;
    seen.add(trigger.toLowerCase());
    triggers.push(trigger);
  }
  return triggers.slice(0, MAX_TRIGGERS);
}

async function request(fetchImpl: Fetch, url: string, init: RequestInit = {}): Promise<unknown> {
  const response = await fetchImpl(url, { ...init, headers: { 'user-agent': AGENT, ...(init.headers ?? {}) }, signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!response.ok) throw new Error(`${new URL(url).host} answered ${response.status}`);
  return response.json();
}

interface WikiPages {
  query?: { pages?: Record<string, { pageid: number; title: string; index?: number; extract?: string; thumbnail?: { source?: string } }> };
}

export async function searchWikipedia(fetchImpl: Fetch, query: string, chars: number): Promise<Candidate[]> {
  const url = `${WIKI}?action=query&generator=search&gsrsearch=${encodeURIComponent(query)}&gsrlimit=${PER_SOURCE}&prop=extracts|pageimages&exintro=1&explaintext=1&exlimit=max&exchars=${chars}&piprop=thumbnail&pithumbsize=${COVER_WIDTH}&format=json`;
  const data = (await request(fetchImpl, url)) as WikiPages;
  return Object.values(data.query?.pages ?? {})
    .sort((a, b) => (a.index ?? 0) - (b.index ?? 0))
    .filter((page) => page.extract?.trim() && !/\bmay (also )?refer to\b/i.test(page.extract.slice(0, 300)))
    .map((page) => ({
      source: 'Wikipedia' as const,
      ref: String(page.pageid),
      title: page.title,
      detail: '',
      summary: cut(page.extract ?? '', chars),
      triggers: suggestTriggers(query, page.title),
      cover: page.thumbnail?.source ?? '',
    }));
}

interface AniListPage {
  data?: {
    Page?: {
      media?: { id: number; title?: { romaji?: string; english?: string; native?: string }; synonyms?: string[]; format?: string; startDate?: { year?: number }; description?: string; coverImage?: { large?: string } }[];
    };
  };
}

export async function searchAniList(fetchImpl: Fetch, query: string, chars: number): Promise<Candidate[]> {
  const graphql = `query($q:String){Page(perPage:${PER_SOURCE}){media(search:$q){id title{romaji english native} synonyms format startDate{year} description(asHtml:false) coverImage{large}}}}`;
  const data = (await request(fetchImpl, ANILIST, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ query: graphql, variables: { q: query } }),
  })) as AniListPage;
  return (data.data?.Page?.media ?? [])
    .map((media) => ({ media, description: plain(media.description ?? '') }))
    .filter(({ description }) => description)
    .map(({ media, description }) => {
      const title = media.title?.english || media.title?.romaji || media.title?.native || query;
      return {
        source: 'AniList' as const,
        ref: String(media.id),
        title,
        detail: [media.format?.toLowerCase().replace(/_/g, ' '), media.startDate?.year].filter(Boolean).join(', '),
        summary: cut(description, chars),
        triggers: suggestTriggers(query, title, media.title?.romaji, ...(media.synonyms ?? [])),
        cover: media.coverImage?.large ?? '',
      };
    });
}

// Wikipedia first. A source that fails is reported, not hidden, and only an all-sources failure throws.
export async function search(fetchImpl: Fetch, query: string, chars: number): Promise<SearchOutcome> {
  const settled = await Promise.allSettled([searchWikipedia(fetchImpl, query, chars), searchAniList(fetchImpl, query, chars)]);
  const names = ['Wikipedia', 'AniList'];
  const results = settled.flatMap((entry) => (entry.status === 'fulfilled' ? entry.value : []));
  const errors = settled.flatMap((entry, index) => (entry.status === 'rejected' ? [`${names[index]}: ${entry.reason instanceof Error ? entry.reason.message : String(entry.reason)}`] : []));
  if (!results.length && errors.length === settled.length) throw new Error(`Both lookups failed. ${errors.join('; ')}`);
  return { results, errors };
}

export const ARCHIVIST_PROMPT = `You are a precise lorebook archivist for creative writing and roleplay systems. Your task is to extract factual, dense, high-signal lorebook entries from the provided reference article.

### Extraction Rules:
1. **Strict Grounding:** Rely ONLY on facts explicitly stated in the provided text. Do NOT invent, extrapolate, or add outside tropes.
2. **Atomic Entries:** Break the material into separate, focused entries about one subject each:
   - **Overview** (always triggered: what the subject is, its setting, and the facts that matter most; for fiction also tone and central themes)
   - **People and Characters** (one entry per major person or character: name, appearance, personality or role, and relationships)
   - **Places, Things and Concepts** (one entry per notable place, object, organization, event, rule or term, with the facts the text gives about it)
3. **Dense, Token-Efficient Prose:** Write in concise, third-person declarative sentences. Avoid filler words, meta-commentary ("In this article...") and citation or publication trivia unless essential.
4. **Smart Trigger Keywords:** Provide 2-5 lowercase keywords per entry (first name, last name, aliases, key terms). Exclude common English stopwords so entries do not trigger accidentally.
5. **Output Format:** Output ONLY a valid JSON array matching the exact schema below. Do not include markdown fences, greetings, or explanations before or after the JSON.

### JSON Schema & Example:
[
  {
    "name": "Subject Overview",
    "alwaysActive": true,
    "keywords": ["subject title", "alternate title"],
    "content": "Concise 3-5 sentence summary of what the subject is, its setting, the central facts or dynamic, and the atmosphere if it is fiction."
  },
  {
    "name": "Entry Name",
    "alwaysActive": false,
    "keywords": ["first name", "last name", "nickname"],
    "content": "Concise summary of the facts the text gives: appearance and traits for a person, features and history for a place or thing, key relationships."
  }
]`;

export const archivistRequest = (text: string, instruction = DEFAULT_INSTRUCTION) => `${instruction.trim() || DEFAULT_INSTRUCTION}\n\n### Reference Text:\n${text}`;

export interface LoreDraft {
  name: string;
  alwaysActive: boolean;
  keywords: string[];
  content: string;
}

const MAX_ENTRIES = 20;
// With a short source the model pads the list with entries that only say the text has no details; a long entry with such a phrase is real content.
const PLACEHOLDER = /\bnot (?:specified|stated|described|mentioned|provided|given|detailed)\b|\bno (?:specific |further |other )?(?:details|information)\b|\b(?:is|are|was|were|remains?) (?:unclear|unknown)\b/i;
const PLACEHOLDER_MAX_CHARS = 200;
const MAX_NAME = 80;
const MAX_CONTENT = 1500;

// An empty list means the reply was not the JSON array the prompt asks for.
const SALVAGE_TRIES = 200;

// A reply cut off by the token limit still has complete entries: close the array after the last object that parses.
function parseArray(text: string): unknown {
  const end = text.lastIndexOf(']');
  if (end >= 0) {
    try {
      return JSON.parse(text.slice(0, end + 1));
    } catch {
      // fall through to the cut-off case
    }
  }
  let close = text.lastIndexOf('}');
  for (let tries = 0; close > 0 && tries < SALVAGE_TRIES; tries++) {
    try {
      return JSON.parse(`${text.slice(0, close + 1)}]`);
    } catch {
      close = text.lastIndexOf('}', close - 1);
    }
  }
  return null;
}

export function parseEntries(reply: string): LoreDraft[] {
  const body = reply.replace(/```(?:json)?/gi, '');
  const start = body.indexOf('[');
  if (start < 0) return [];
  const data = parseArray(body.slice(start));
  if (!Array.isArray(data)) return [];
  const drafts: LoreDraft[] = [];
  for (const item of data.slice(0, MAX_ENTRIES)) {
    const entry = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>;
    const name = typeof entry.name === 'string' ? entry.name.trim().slice(0, MAX_NAME) : '';
    const content = typeof entry.content === 'string' ? entry.content.trim().slice(0, MAX_CONTENT) : '';
    if (!name || !content || (content.length <= PLACEHOLDER_MAX_CHARS && PLACEHOLDER.test(content))) continue;
    drafts.push({ name, alwaysActive: entry.alwaysActive === true, keywords: suggestTriggers(...(Array.isArray(entry.keywords) ? entry.keywords.map(String) : [])), content });
  }
  return drafts;
}

const COVER_HOST = /(^|\.)(wikimedia\.org|anilist\.co)$/;
const COVER_TYPE = /^image\/(jpeg|png|webp|gif)$/;

// Only the two cover hosts are fetched, so a search result cannot point the app at another address.
export async function downloadCover(fetchImpl: Fetch, url: string): Promise<string> {
  const parsed = new URL(url);
  if (parsed.protocol !== 'https:' || !COVER_HOST.test(parsed.hostname)) throw new Error('Cover not allowed from this address');
  const response = await fetchImpl(url, { headers: { 'user-agent': AGENT }, signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!response.ok) throw new Error(`${parsed.host} answered ${response.status}`);
  const type = (response.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase();
  if (!COVER_TYPE.test(type)) throw new Error('The cover is not an image');
  const bytes = Buffer.from(await response.arrayBuffer());
  if (!bytes.length || bytes.length > MAX_COVER_BYTES) throw new Error('The cover is empty or too large');
  return `data:${type};base64,${bytes.toString('base64')}`;
}

const TRAILING_SECTIONS = /\n+==\s*(See also|Notes|References|External links|Further reading|Bibliography)\s*==[\s\S]*$/i;

interface AniListDetail {
  data?: {
    Media?: {
      description?: string;
      characters?: { edges?: { role?: string; node?: { name?: { full?: string } } }[] };
    } | null;
  };
}

// The whole article for Wikipedia (the extracts API only allows 1200 characters when asked for a length); the description and character list for AniList.
export async function fullText(fetchImpl: Fetch, source: string, ref: string): Promise<string> {
  if (!/^\d+$/.test(ref)) throw new Error('Bad reference');
  if (source === 'Wikipedia') {
    const data = (await request(fetchImpl, `${WIKI}?action=query&prop=extracts&explaintext=1&format=json&pageids=${ref}`)) as WikiPages;
    const extract = Object.values(data.query?.pages ?? {})[0]?.extract?.trim() ?? '';
    if (!extract) throw new Error('The article has no text');
    return extract.replace(TRAILING_SECTIONS, '').trim();
  }
  if (source === 'AniList') {
    const graphql = 'query($id:Int){Media(id:$id){description(asHtml:false) characters(perPage:15,sort:[ROLE,FAVOURITES_DESC]){edges{role node{name{full}}}}}}';
    const data = (await request(fetchImpl, ANILIST, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ query: graphql, variables: { id: Number(ref) } }),
    })) as AniListDetail;
    const media = data.data?.Media;
    const description = plain(media?.description ?? '');
    if (!description) throw new Error('The entry has no description');
    const characters = (media?.characters?.edges ?? []).flatMap((edge) => (edge.node?.name?.full ? [`${edge.node.name.full} (${(edge.role ?? '').toLowerCase()})`] : []));
    return characters.length ? `${description}\n\nCharacters: ${characters.join(', ')}` : description;
  }
  throw new Error('Unknown source');
}
