import { describe, expect, it } from 'vitest';
import { DEFAULT_INSTRUCTION } from './defaults';
import { archivistRequest, cut, downloadCover, fullText, parseEntries, search, searchAniList, searchWikipedia, suggestTriggers } from './logic';

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const asFetch = (handler: (url: string, init?: RequestInit) => Response | Promise<Response>) => handler as unknown as typeof fetch;

const wikiBody = {
  query: {
    pages: {
      '9': { pageid: 9, title: 'Nana (disambiguation)', index: 2, extract: 'Nana may refer to:' },
      '7': { pageid: 7, title: 'Nana & Kaoru', index: 1, extract: 'Nana & Kaoru is a Japanese manga series by Ryuta Amazume.', thumbnail: { source: 'https://upload.wikimedia.org/c.jpg' } },
      '8': { pageid: 8, title: 'Nana (manga)', index: 3, extract: 'Nana is a manga by Ai Yazawa.' },
    },
  },
};
const aniBody = {
  data: { Page: { media: [{ id: 5, title: { romaji: 'Nana to Kaoru', english: 'Nana & Kaoru' }, synonyms: ['N&K'], format: 'TV_SHORT', startDate: { year: 2018 }, description: 'Kaoru loves Nana.<br><br>(Source: X)', coverImage: { large: 'https://s4.anilist.co/c.jpg' } }, { id: 6, title: { romaji: 'No text' }, description: '' }] } },
};

describe('suggestTriggers', () => {
  it('drops short and repeated names', () => {
    expect(suggestTriggers('Nana to Kaoru', 'nana to kaoru', 'N&K', 'ab', undefined, 'Nana & Kaoru')).toEqual(['Nana to Kaoru', 'N&K', 'Nana & Kaoru']);
  });

  it('removes markdown the model left on a name', () => {
    expect(suggestTriggers('**Kaoru Sugimura**', '_Nana_')).toEqual(['Kaoru Sugimura', 'Nana']);
  });
});

describe('cut', () => {
  it('ends on a sentence when one fits', () => {
    expect(cut('First sentence here. Second sentence is long.', 30)).toBe('First sentence here.');
    expect(cut('short', 30)).toBe('short');
  });
});

describe('searchWikipedia', () => {
  it('returns the hits in search order without disambiguation pages', async () => {
    let requested = '';
    const results = await searchWikipedia(asFetch((url) => ((requested = url), json(wikiBody))), 'Nana to Kaoru', 500);
    expect(results.map((entry) => entry.title)).toEqual(['Nana & Kaoru', 'Nana (manga)']);
    expect(results[0]).toMatchObject({ source: 'Wikipedia', ref: '7', summary: 'Nana & Kaoru is a Japanese manga series by Ryuta Amazume.', triggers: ['Nana to Kaoru', 'Nana & Kaoru'], cover: 'https://upload.wikimedia.org/c.jpg' });
    expect(results[1].cover).toBe('');
    expect(requested).toContain('gsrsearch=Nana%20to%20Kaoru');
  });

  it('finds nothing for a miss', async () => {
    expect(await searchWikipedia(asFetch(() => json({ batchcomplete: '' })), 'zzzz', 500)).toEqual([]);
  });
});

describe('searchAniList', () => {
  it('maps the media, skips entries without a description and strips markup', async () => {
    const results = await searchAniList(asFetch(() => json(aniBody)), 'Nana to Kaoru', 500);
    expect(results).toEqual([
      { source: 'AniList', ref: '5', title: 'Nana & Kaoru', detail: 'tv short, 2018', summary: 'Kaoru loves Nana. (Source: X)', triggers: ['Nana to Kaoru', 'Nana & Kaoru', 'N&K'], cover: 'https://s4.anilist.co/c.jpg' },
    ]);
  });
});

describe('search', () => {
  it('lists Wikipedia results before AniList results', async () => {
    const outcome = await search(asFetch((url) => (url.includes('wikipedia') ? json(wikiBody) : json(aniBody))), 'Nana to Kaoru', 500);
    expect(outcome.results.map((entry) => entry.source)).toEqual(['Wikipedia', 'Wikipedia', 'AniList']);
    expect(outcome.errors).toEqual([]);
  });

  it('reports a source that failed and keeps the other results', async () => {
    const outcome = await search(asFetch((url) => (url.includes('wikipedia') ? json(wikiBody) : json({}, 500))), 'Nana to Kaoru', 500);
    expect(outcome.results).toHaveLength(2);
    expect(outcome.errors).toEqual(['AniList: graphql.anilist.co answered 500']);
  });

  it('throws when every source failed, but not when they only found nothing', async () => {
    await expect(search(asFetch(() => json({}, 503)), 'Nana', 500)).rejects.toThrow('Both lookups failed');
    const empty = await search(asFetch((url) => (url.includes('wikipedia') ? json({}) : json({ data: { Page: { media: [] } } }))), 'zzzz', 500);
    expect(empty).toEqual({ results: [], errors: [] });
  });
});

describe('parseEntries', () => {
  const entry = { name: 'Nana Chigusa', alwaysActive: false, keywords: ['nana', 'chigusa', 'ab'], content: 'A student.' };

  it('reads the JSON array, with or without a fence and text around it', () => {
    const json = JSON.stringify([{ name: 'Series Overview', alwaysActive: true, keywords: ['nana to kaoru'], content: 'A manga.' }, entry]);
    const expected = [
      { name: 'Series Overview', alwaysActive: true, keywords: ['nana to kaoru'], content: 'A manga.' },
      { name: 'Nana Chigusa', alwaysActive: false, keywords: ['nana', 'chigusa'], content: 'A student.' },
    ];
    expect(parseEntries(json)).toEqual(expected);
    expect(parseEntries(`Here you go:\n\`\`\`json\n${json}\n\`\`\``)).toEqual(expected);
  });

  it('keeps the complete entries of a reply that was cut off', () => {
    const cut = JSON.stringify([entry]).slice(0, -1);
    const reply = `${cut},{"name":"Second","content":"Has a } inside","keywords":["x"]},{"name":"Third","content":"tru`;
    expect(parseEntries(reply).map((item) => item.name)).toEqual(['Nana Chigusa', 'Second']);
  });

  it('keeps a long entry that happens to say something was not done, and drops a short one with no information', () => {
    const real = { name: 'Mooring mast', alwaysActive: false, keywords: ['mast'], content: `The mooring mast was never used for airships because of the high winds at that height, and the docking platform on the top floor was not built as drawn. ${'It remained a plain antenna base. '.repeat(3)}` };
    expect(parseEntries(JSON.stringify([real, { name: 'Empty', content: 'The role is not specified.' }])).map((item) => item.name)).toEqual(['Mooring mast']);
    expect(parseEntries(JSON.stringify([{ name: 'Short', content: 'The ceremony was not held.' }])).map((item) => item.name)).toEqual(['Short']);
  });

  it('skips entries without a name or content and ignores a bad reply', () => {
    expect(parseEntries(JSON.stringify([{ name: '', content: 'x' }, { name: 'Y', content: '  ' }, 'text', null, entry]))).toHaveLength(1);
    expect(parseEntries(JSON.stringify([{ name: 'Waka', content: 'A supporting character whose role is not specified.' }, { name: 'Ken', content: 'The text gives no details about him.' }, entry]))).toHaveLength(1);
    expect(parseEntries('I cannot do that.')).toEqual([]);
    expect(parseEntries('[{"name": "Cut off", "content": "text"')).toEqual([]);
    expect(parseEntries('{"name":"x"}')).toEqual([]);
  });
});

describe('archivistRequest', () => {
  it('uses the default instruction unless a non-empty one is given', () => {
    expect(archivistRequest('TEXT')).toBe(`${DEFAULT_INSTRUCTION}\n\n### Reference Text:\nTEXT`);
    expect(archivistRequest('TEXT', '  ')).toBe(archivistRequest('TEXT'));
    expect(archivistRequest('TEXT', 'Focus on the villains.')).toBe('Focus on the villains.\n\n### Reference Text:\nTEXT');
  });
});

describe('downloadCover', () => {
  const image = (type = 'image/jpeg', bytes = [1, 2, 3]) => new Response(new Uint8Array(bytes), { status: 200, headers: { 'content-type': type } });

  it('returns a data URL for an image from an allowed host', async () => {
    expect(await downloadCover(asFetch(() => image()), 'https://s4.anilist.co/c.jpg')).toBe('data:image/jpeg;base64,AQID');
    expect(await downloadCover(asFetch(() => image('image/png')), 'https://upload.wikimedia.org/c.png')).toBe('data:image/png;base64,AQID');
  });

  it('refuses other hosts, plain http, non-images and large files', async () => {
    const never = asFetch(() => {
      throw new Error('must not be fetched');
    });
    await expect(downloadCover(never, 'https://example.com/c.jpg')).rejects.toThrow('not allowed');
    await expect(downloadCover(never, 'http://s4.anilist.co/c.jpg')).rejects.toThrow('not allowed');
    await expect(downloadCover(never, 'https://anilist.co.evil.example/c.jpg')).rejects.toThrow('not allowed');
    await expect(downloadCover(asFetch(() => image('text/html')), 'https://s4.anilist.co/c.jpg')).rejects.toThrow('not an image');
    await expect(downloadCover(asFetch(() => image('image/jpeg', new Array(600_001).fill(1))), 'https://s4.anilist.co/c.jpg')).rejects.toThrow('too large');
  });
});

describe('fullText', () => {
  it('reads the whole Wikipedia article and drops the trailing sections', async () => {
    let requested = '';
    const fetchImpl = asFetch((url) => ((requested = url), json({ query: { pages: { '7': { pageid: 7, title: 'X', extract: 'Intro.\n\n\n== Plot ==\nThe plot.\n\n\n== References ==\nSome refs.' } } } })));
    expect(await fullText(fetchImpl, 'Wikipedia', '7')).toBe('Intro.\n\n\n== Plot ==\nThe plot.');
    expect(requested).toContain('pageids=7');
    expect(requested).not.toContain('exchars');
  });

  it('adds the AniList characters after the description', async () => {
    const body = { data: { Media: { description: 'A story.<br>More.', characters: { edges: [{ role: 'MAIN', node: { name: { full: 'Kaoru' } } }, { role: 'SUPPORTING', node: { name: { full: 'Nana' } } }] } } } };
    expect(await fullText(asFetch(() => json(body)), 'AniList', '5')).toBe('A story. More.\n\nCharacters: Kaoru (main), Nana (supporting)');
  });

  it('refuses a reference that is not a number or an unknown source', async () => {
    await expect(fullText(asFetch(() => json({})), 'Wikipedia', '7|8&x=1')).rejects.toThrow('Bad reference');
    await expect(fullText(asFetch(() => json({})), 'Other', '7')).rejects.toThrow('Unknown source');
  });
});
