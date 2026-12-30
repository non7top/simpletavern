import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { BackendType } from '../../../shared/backends';
import { chatStream, listModels } from '../llm';

const seen: string[] = [];
let target: Server;
let source: Server;
const listen = (server: Server) => new Promise<number>((resolve) => server.listen(0, '127.0.0.1', () => resolve((server.address() as AddressInfo).port)));

describe('redirects', () => {
  let url = '';
  beforeAll(async () => {
    target = createServer((req, res) => {
      seen.push(JSON.stringify(req.headers));
      res.end('{}');
    });
    const port = await listen(target);
    source = createServer((_req, res) => res.writeHead(307, { Location: `http://127.0.0.1:${port}/` }).end());
    url = `http://127.0.0.1:${await listen(source)}`;
  });
  afterAll(() => {
    source.close();
    target.close();
  });

  it.each(['anthropic', 'gemini', 'kobold', 'horde'] as BackendType[])('%s never follows one', async (backend) => {
    const config = { backend, baseUrl: url, apiKey: 'secret' };
    await expect(listModels(config)).rejects.toThrow(/redirect/);
    await expect(chatStream(config, { model: 'm', messages: [{ role: 'user', content: 'x' }] }, () => undefined)).rejects.toThrow(/redirect/);
    expect(seen).toEqual([]);
  });

  it('openai does not carry the key to another host', async () => {
    await listModels({ baseUrl: url, apiKey: 'secret' }).catch(() => undefined);
    expect(seen.join()).not.toContain('secret');
  });
});
