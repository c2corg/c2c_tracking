import dns from 'node:dns';
import type { IncomingMessage } from 'node:http';
import { Readable } from 'node:stream';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { getExternalFile, isExternalUrl, publicLookup } from '../../../src/helpers/external-url.ts';

describe('isExternalUrl', () => {
  it.each(['https://oss.coros.com/fit/123.fit', 'http://files.example.org/a.fit', 'https://93.184.215.14/a.fit'])(
    'accepts %s',
    (url) => {
      expect(isExternalUrl(url)).toBe(true);
    },
  );

  it.each([
    'not a url',
    'file:///etc/passwd',
    'ftp://files.example.org/a.fit',
    'http://localhost:8080/health',
    'http://api.localhost/',
    'http://metadata.google.internal/',
    'http://printer.local/',
    'http://127.0.0.1:8081/metrics',
    'http://10.1.2.3/',
    'http://172.20.0.5/',
    'http://192.168.1.1/',
    'http://169.254.169.254/latest/meta-data/',
    'http://0.0.0.0/',
    'http://[::1]/',
    'http://[fd00::1]/',
    'http://[fe80::1]/',
    'http://[::ffff:127.0.0.1]/',
    'http://224.0.0.1/',
    'http://239.255.255.250/',
    'http://255.255.255.255/',
    'http://192.0.0.170/',
    'http://198.18.0.1/',
    'http://[64:ff9b::7f00:1]/',
    'http://[2002:7f00:1::]/',
    'http://[ff02::1]/',
  ])('refuses %s', (url) => {
    expect(isExternalUrl(url)).toBe(false);
  });
});

describe('publicLookup', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const resolveTo = (...addresses: dns.LookupAddress[]): unknown =>
    vi
      .spyOn(dns, 'lookup')
      .mockImplementation(((
        _hostname: string,
        _options: unknown,
        callback: (error: null, addresses: dns.LookupAddress[]) => void,
      ) => callback(null, addresses)) as never);

  const lookup = (
    hostname: string,
    all: boolean,
  ): Promise<{ error: NodeJS.ErrnoException | null; address: unknown; family: number | undefined }> =>
    new Promise<{ error: NodeJS.ErrnoException | null; address: unknown; family: number | undefined }>((resolve) => {
      publicLookup(hostname, { all }, (error, address, family) => resolve({ error, address, family }));
    });

  it('gives the address of a public name', async () => {
    resolveTo({ address: '93.184.215.14', family: 4 });

    expect(await lookup('files.example.org', false)).toEqual({
      error: null,
      address: '93.184.215.14',
      family: 4,
    });
    expect(await lookup('files.example.org', true)).toEqual({
      error: null,
      address: [{ address: '93.184.215.14', family: 4 }],
      family: undefined,
    });
  });

  it.each([
    [{ address: '127.0.0.1', family: 4 }],
    [
      { address: '93.184.215.14', family: 4 },
      { address: '10.0.0.1', family: 4 },
    ],
    [{ address: '::1', family: 6 }],
  ])('refuses a name with an internal address (%j)', async (...addresses) => {
    resolveTo(...addresses);

    const { error } = await lookup('127.0.0.1.example.org', false);
    expect(error?.code).toBe('EINTERNAL');
  });

  it('passes the DNS errors on', async () => {
    vi.spyOn(dns, 'lookup').mockImplementation(((_hostname: string, _options: unknown, callback: (e: Error) => void) =>
      callback(Object.assign(new Error('not found'), { code: 'ENOTFOUND' }))) as never);

    const { error } = await lookup('nowhere.example.org', false);
    expect(error?.code).toBe('ENOTFOUND');
  });
});

describe('getExternalFile', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const response = (
    statusCode: number,
    body: Buffer | Buffer[] = [],
    headers: Record<string, string> = {},
  ): IncomingMessage =>
    Object.assign(Readable.from(Array.isArray(body) ? body : [body]), {
      statusCode,
      headers,
    }) as unknown as IncomingMessage;

  it('downloads a file', async () => {
    const get = vi.fn().mockResolvedValueOnce(response(200, Buffer.from([1, 2, 3])));

    const file = await getExternalFile('https://oss.coros.com/fit/1.fit', { maxBytes: 10 }, get);

    expect(new Uint8Array(file)).toEqual(new Uint8Array([1, 2, 3]));
    expect(get).toHaveBeenCalledWith('https://oss.coros.com/fit/1.fit', expect.any(AbortSignal));
  });

  it('follows a redirection to a public host', async () => {
    const get = vi
      .fn()
      .mockResolvedValueOnce(response(302, [], { location: '/fit/2.fit' }))
      .mockResolvedValueOnce(response(200, Buffer.from([1])));

    await getExternalFile('https://oss.coros.com/fit/1.fit', { maxBytes: 10 }, get);

    expect(get).toHaveBeenLastCalledWith('https://oss.coros.com/fit/2.fit', expect.any(AbortSignal));
  });

  it('refuses a redirection to an internal host', async () => {
    const get = vi.fn().mockResolvedValueOnce(response(302, [], { location: 'http://169.254.169.254/latest/' }));

    await expect(getExternalFile('https://oss.coros.com/fit/1.fit', { maxBytes: 10 }, get)).rejects.toThrow(
      /Not an external URL/,
    );
    expect(get).toHaveBeenCalledTimes(1);
  });

  it('stops after a few redirections', async () => {
    const get = vi.fn().mockImplementation(() => Promise.resolve(response(302, [], { location: '/again' })));

    await expect(getExternalFile('https://oss.coros.com/', { maxBytes: 10, maxRedirects: 2 }, get)).rejects.toThrow(
      /More than 2 redirections/,
    );
    expect(get).toHaveBeenCalledTimes(3);
  });

  it('refuses an error status', async () => {
    const get = vi.fn().mockResolvedValueOnce(response(404));

    await expect(getExternalFile('https://oss.coros.com/fit/1.fit', { maxBytes: 10 }, get)).rejects.toThrow(
      /status code 404/,
    );
  });

  it('refuses a file announced over the cap', async () => {
    const get = vi.fn().mockResolvedValueOnce(response(200, Buffer.alloc(1), { 'content-length': '11' }));

    await expect(getExternalFile('https://oss.coros.com/fit/1.fit', { maxBytes: 10 }, get)).rejects.toThrow(
      /File over 10 bytes/,
    );
  });

  it('stops reading a file over the cap', async () => {
    const get = vi.fn().mockResolvedValueOnce(response(200, [Buffer.alloc(6), Buffer.alloc(6), Buffer.alloc(6)]));

    await expect(getExternalFile('https://oss.coros.com/fit/1.fit', { maxBytes: 10 }, get)).rejects.toThrow(
      /File over 10 bytes/,
    );
  });

  it('refuses a name resolving to an internal address when connecting', async () => {
    vi.spyOn(dns, 'lookup').mockImplementation(((
      _hostname: string,
      _options: unknown,
      callback: (error: null, addresses: dns.LookupAddress[]) => void,
    ) => callback(null, [{ address: '127.0.0.1', family: 4 }])) as never);

    await expect(getExternalFile('http://127.0.0.1.example.org/a.fit', { maxBytes: 10 })).rejects.toThrow(
      /Internal address refused/,
    );
  });
});
