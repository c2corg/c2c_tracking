import dns from 'node:dns';
import type { IncomingMessage } from 'node:http';
import http from 'node:http';
import https from 'node:https';
import { BlockList, isIP, type LookupFunction } from 'node:net';

// Addresses a URL received from a vendor must not point to: the service would otherwise fetch internal resources
const internal = new BlockList();
for (const [network, prefix] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  // multicast, reserved and broadcast
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
] as const) {
  internal.addSubnet(network, prefix, 'ipv4');
}
for (const [network, prefix] of [
  ['::', 128],
  ['::1', 128],
  // NAT64 and 6to4: IPv4 addresses, internal ones too, in IPv6 addresses
  ['64:ff9b::', 96],
  ['64:ff9b:1::', 48],
  ['2002::', 16],
  ['fc00::', 7],
  ['fe80::', 10],
  ['ff00::', 8],
] as const) {
  internal.addSubnet(network, prefix, 'ipv6');
}

const isInternalAddress = (address: string, family: number): boolean =>
  internal.check(address, family === 6 ? 'ipv6' : 'ipv4');

/** Checks that a URL received from a vendor (e.g. a file to download) is an http(s) URL of a public host. */
export const isExternalUrl = (value: string): boolean => {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    return false;
  }
  const host = url.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.internal') || host.endsWith('.local')) {
    return false;
  }
  const version = isIP(host);
  return version === 0 || !isInternalAddress(host, version);
};

/**
 * The DNS lookup of the connections to a vendor URL: an error if the name has an internal address. Checked when
 * connecting, so a name that resolves to an internal address (or changes after a check) is refused too.
 */
export const publicLookup: LookupFunction = (hostname, options, callback) => {
  dns.lookup(hostname, { ...options, all: true }, (error, addresses) => {
    if (error) {
      callback(error, '', 0);
      return;
    }
    if (addresses.length === 0 || addresses.some(({ address, family }) => isInternalAddress(address, family))) {
      callback(Object.assign(new Error(`Internal address refused for ${hostname}`), { code: 'EINTERNAL' }), '', 0);
      return;
    }
    if (options.all) {
      callback(null, addresses);
    } else {
      const [{ address, family }] = addresses as [dns.LookupAddress];
      callback(null, address, family);
    }
  });
};

export type ExternalGet = (url: string, signal: AbortSignal) => Promise<IncomingMessage>;

const requestExternal: ExternalGet = (url, signal) =>
  new Promise((resolve, reject) => {
    const client = url.startsWith('https:') ? https : http;
    client.get(url, { lookup: publicLookup, signal }, resolve).on('error', reject);
  });

// reads a body, refused over `maxBytes`: a vendor file is read whole in memory
const readCapped = (response: IncomingMessage, maxBytes: number): Promise<ArrayBuffer> =>
  new Promise((resolve, reject) => {
    if (Number(response.headers['content-length']) > maxBytes) {
      response.destroy();
      reject(new Error(`File over ${maxBytes} bytes`));
      return;
    }
    const chunks: Buffer[] = [];
    let length = 0;
    response.on('data', (chunk: Buffer) => {
      length += chunk.length;
      if (length > maxBytes) {
        response.destroy();
        reject(new Error(`File over ${maxBytes} bytes`));
        return;
      }
      chunks.push(chunk);
    });
    response.on('end', () => {
      const body = Buffer.concat(chunks);
      resolve(body.buffer.slice(body.byteOffset, body.byteOffset + body.length));
    });
    response.on('error', reject);
  });

/**
 * Downloads a file from a URL received from a vendor: public hosts only, also after a redirection and whatever the
 * DNS answers, at most `maxBytes`, in `timeout` ms.
 */
export const getExternalFile = async (
  url: string,
  { maxBytes, timeout = 30_000, maxRedirects = 3 }: { maxBytes: number; timeout?: number; maxRedirects?: number },
  get: ExternalGet = requestExternal,
): Promise<ArrayBuffer> => {
  const signal = AbortSignal.timeout(timeout);
  let current = url;
  for (let redirects = 0; redirects <= maxRedirects; redirects++) {
    if (!isExternalUrl(current)) {
      throw new Error(`Not an external URL: ${current}`);
    }
    const response = await get(current, signal);
    const status = response.statusCode ?? 0;
    const location = response.headers.location;
    if (status >= 300 && status < 400 && location) {
      response.resume();
      current = new URL(location, current).toString();
      continue;
    }
    if (status < 200 || status >= 300) {
      response.resume();
      throw new Error(`Request failed with status code ${status}`);
    }
    return readCapped(response, maxBytes);
  }
  throw new Error(`More than ${maxRedirects} redirections`);
};
