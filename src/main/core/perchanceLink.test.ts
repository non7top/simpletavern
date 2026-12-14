import { gzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { characterFromShareFile, fetchSharedCharacter, parseShareLink } from './perchanceLink';

const HASH = '0123456789abcdef0123456789abcdef';
const share = (card: unknown) => gzipSync(Buffer.from(JSON.stringify({ addCharacter: card, quickAdd: true })));

describe('parseShareLink', () => {
  it('reads the id and label from a share link', () => {
    expect(parseShareLink(`https://perchance.org/ai-character-chat?data=Lena~${HASH}.gz`)).toEqual({ hash: HASH, label: 'Lena' });
    expect(parseShareLink(` https://www.perchance.org/ai-character-chat/?data=${HASH}.gz `)).toEqual({ hash: HASH, label: '' });
    expect(parseShareLink(`https://perchance.org/ai-character-chat?data=A%20B~${HASH.toUpperCase()}.gz`)).toEqual({ hash: HASH, label: 'A B' });
  });

  it('rejects other hosts, pages and malformed data', () => {
    expect(parseShareLink(`https://evil.example/ai-character-chat?data=Lena~${HASH}.gz`)).toBeNull();
    expect(parseShareLink(`https://perchance.org.evil.example/ai-character-chat?data=Lena~${HASH}.gz`)).toBeNull();
    expect(parseShareLink(`https://perchance.org/other-generator?data=Lena~${HASH}.gz`)).toBeNull();
    expect(parseShareLink(`ftp://perchance.org/ai-character-chat?data=Lena~${HASH}.gz`)).toBeNull();
    expect(parseShareLink('https://perchance.org/ai-character-chat?data=Lena~../../etc.gz')).toBeNull();
    expect(parseShareLink('https://perchance.org/ai-character-chat')).toBeNull();
    expect(parseShareLink('not a url')).toBeNull();
  });
});

describe('characterFromShareFile', () => {
  it('keeps known fields of the right type and drops the rest', () => {
    const fields = characterFromShareFile(
      share({
        name: 'Lena',
        roleInstruction: '# {{char}} Personality:\nCurious.',
        maxParagraphCountPerMessage: 2,
        avatar: { url: 'data:image/png;base64,AAAA', size: 1, shape: 'square' },
        initialMessages: [{ author: 'system', content: 'Hi', hiddenFrom: [] }],
        imagePromptSuffix: ', painterly',
        temperature: 'hot',
        folderPath: '/should/not/copy',
        $types: { evil: 'x' },
      }),
    );
    expect(fields).toEqual({
      name: 'Lena',
      roleInstruction: '# {{char}} Personality:\nCurious.',
      maxParagraphCountPerMessage: 2,
      avatar: { url: 'data:image/png;base64,AAAA', size: 1, shape: 'square' },
      initialMessages: [{ author: 'system', content: 'Hi', hiddenFrom: [] }],
      imagePromptSuffix: ', painterly',
    });
  });

  it('rejects files that are not a gzipped character', () => {
    expect(() => characterFromShareFile(Buffer.from('plain text'))).toThrow(/readable/);
    expect(() => characterFromShareFile(gzipSync(Buffer.from('{"other":1}')))).toThrow(/no character/);
    expect(() => characterFromShareFile(share({ name: '  ' }))).toThrow(/no name/);
    expect(() => characterFromShareFile(share('Lena'))).toThrow(/no character/);
  });
});

describe('fetchSharedCharacter', () => {
  it('downloads the file from the fixed upload host', async () => {
    const urls: string[] = [];
    const fetchImpl = (async (url) => {
      urls.push(String(url));
      return new Response(share({ name: 'Lena' }), { status: 200 });
    }) as typeof fetch;
    const fields = await fetchSharedCharacter(`https://perchance.org/ai-character-chat?data=Lena~${HASH}.gz`, fetchImpl);
    expect(fields.name).toBe('Lena');
    expect(urls).toEqual([`https://user-uploads.perchance.org/file/${HASH}.gz`]);
  });

  it('refuses a bad link without any request and reports an HTTP failure', async () => {
    let calls = 0;
    const fetchImpl = (async () => {
      calls += 1;
      return new Response('nope', { status: 404 });
    }) as typeof fetch;
    await expect(fetchSharedCharacter('https://example.com/?data=x', fetchImpl)).rejects.toThrow(/Not a Perchance character link/);
    expect(calls).toBe(0);
    await expect(fetchSharedCharacter(`https://perchance.org/ai-character-chat?data=Lena~${HASH}.gz`, fetchImpl)).rejects.toThrow(/HTTP 404/);
  });

  it('refuses a file that declares a huge size', async () => {
    const fetchImpl = (async () => new Response(share({ name: 'Lena' }), { status: 200, headers: { 'content-length': String(50 * 1024 * 1024) } })) as typeof fetch;
    await expect(fetchSharedCharacter(`https://perchance.org/ai-character-chat?data=Lena~${HASH}.gz`, fetchImpl)).rejects.toThrow(/too large/);
  });
});
