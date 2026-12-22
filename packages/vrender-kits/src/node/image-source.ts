import { Resolver } from 'dns/promises';
import { isIP } from 'net';
import { request, type RequestOptions } from 'https';
import type { IncomingMessage } from 'http';
import ipaddr from 'ipaddr.js';
import { MAX_BYTES, verifyRaster } from '../env/contributions/raster';

const DEADLINE_MS = 5000;

/** Accept DNS names only, with the same ASCII representation for configuration and requests. */
function hostname(name: string): string {
  if (
    typeof name !== 'string' ||
    name.length > 253 ||
    isIP(name) ||
    !name.includes('.') ||
    name.split('.').some(label => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label))
  ) {
    throw new Error('Expected an exact ASCII DNS name');
  }
  const canonical = new URL('https://' + name).hostname;
  if (canonical !== name.toLowerCase() || isIP(canonical)) {
    throw new Error('Invalid image host');
  }
  return canonical;
}

/** Authorize before any DNS traffic and discard fragments before coalescing requests. */
function authorize(input: string, hosts: Set<string>): URL {
  if (
    typeof input !== 'string' ||
    input.length > 8192 ||
    !/^https:\/\/[^/?#]+/i.test(input) ||
    /[\s\\]/.test(input) ||
    Array.from(input).some(char => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127) ||
    input.split('/')[2].includes('@')
  ) {
    throw new Error('Invalid image URL');
  }
  const url = new URL(input);
  if (url.protocol !== 'https:' || url.username || url.password || url.port || !hosts.has(url.hostname)) {
    throw new Error('Image origin denied');
  }
  url.hash = '';
  return url;
}

/** Reject the entire answer on any special-use address, before IPv4 mapping can erase its family. */
function checkAddress(address: string, family: 4 | 6) {
  if (address.includes('%') || isIP(address) !== family) {
    throw new Error('Invalid address family');
  }
  const ip = ipaddr.parse(address);
  // Restrict IPv6 to global unicast, excluding the former 6bone allocation as well.
  if (
    (ip instanceof ipaddr.IPv6 &&
      (ip.isIPv4MappedAddress() || (ip.parts[0] & 0xe000) !== 0x2000 || ip.parts[0] === 0x3ffe)) ||
    ip.range() !== 'unicast'
  ) {
    throw new Error('Non-public address');
  }
  return { ip: address, family };
}

/** Only a valid empty RRset is optional. NXDOMAIN and resolver failures must fail closed. */
function noRecords(error: { code?: string }): string[] {
  if (error.code === 'ENODATA') {
    return [];
  }
  throw error;
}

/** Require both queries to finish before selecting one validated numeric endpoint. */
async function resolveTarget(resolver: Resolver, domain: string) {
  const [v4, v6] = await Promise.all([
    resolver.resolve4(domain).catch(noRecords),
    resolver.resolve6(domain).catch(noRecords)
  ]);
  const targets = [...v4.map(ip => checkAddress(ip, 4)), ...v6.map(ip => checkAddress(ip, 6))];
  if (!targets.length) {
    throw new Error('No image address');
  }
  return targets[0];
}

/** Count actual bytes, including chunked bodies, and reject ambiguous representation headers. */
async function consume(response: IncomingMessage): Promise<Buffer> {
  try {
    const { headers, rawHeaders } = response;
    const types = rawHeaders.filter((key, i) => i % 2 === 0 && key.toLowerCase() === 'content-type');
    const mime = headers['content-type']?.split(';')[0].trim().toLowerCase();
    const length = headers['content-length'];
    if (
      response.statusCode !== 200 ||
      types.length !== 1 ||
      (mime !== 'image/png' && mime !== 'image/jpeg') ||
      (headers['content-encoding'] !== undefined && headers['content-encoding'] !== 'identity') ||
      (length !== undefined && (!/^\d+$/.test(length) || Number(length) > MAX_BYTES))
    ) {
      throw new Error('Unexpected image response');
    }
    let size = 0;
    const chunks: Buffer[] = [];
    for await (const chunk of response) {
      size += chunk.length;
      if (size > MAX_BYTES) {
        throw new Error('Image too large');
      }
      chunks.push(chunk);
    }
    if (!response.complete || (length !== undefined && Number(length) !== size)) {
      throw new Error('Incomplete image');
    }
    return verifyRaster(Buffer.concat(chunks, size), mime);
  } finally {
    response.destroy();
  }
}

/** Use a fresh connection to the IP while retaining the DNS identity for TLS and HTTP. */
async function download(url: URL, parent: AbortSignal): Promise<Buffer> {
  const resolver = new Resolver();
  const controller = new AbortController();
  const { signal } = controller;
  // One deadline includes DNS, connection establishment and all body reads.
  const abort = () => {
    controller.abort();
    resolver.cancel();
  };
  if (parent.aborted) {
    throw new Error('Image session closed');
  }
  parent.addEventListener('abort', abort, { once: true });
  const timer = setTimeout(abort, DEADLINE_MS);
  try {
    // Settle promptly even if the underlying resolver delivers its result after cancellation.
    const cancelled = new Promise<never>((resolve, reject) => {
      signal.addEventListener('abort', () => reject(new Error('Image request cancelled')), { once: true });
    });
    const target = await Promise.race([resolveTarget(resolver, url.hostname), cancelled]);
    if (signal.aborted) {
      throw new Error('Image request cancelled');
    }
    const transfer = new Promise<Buffer>((resolve, reject) => {
      const options: RequestOptions & { autoSelectFamily: false } = {
        hostname: target.ip,
        family: target.family,
        port: 443,
        method: 'GET',
        path: url.pathname + url.search,
        agent: false,
        autoSelectFamily: false,
        headers: { Host: url.hostname, 'Accept-Encoding': 'identity' },
        servername: url.hostname,
        rejectUnauthorized: true,
        signal
      };
      const req = request(options, response => resolve(consume(response)));
      req.once('error', reject);
      req.end();
    });
    return await Promise.race([transfer, cancelled]);
  } finally {
    clearTimeout(timer);
    parent.removeEventListener('abort', abort);
    resolver.cancel();
  }
}

/** Create a server-owned source. No transport options are accepted from the image URL. */
export function createHttpsImageSource(options: { hosts: readonly string[] }) {
  const hosts = new Set(options.hosts.map(hostname));
  return Object.freeze({
    /** Normalize and authorize an image before adding it to a stage queue. */
    key(input: string): string {
      return authorize(input, hosts).href;
    },
    /** Recheck authorization even when the source is used directly. */
    async read(input: string, signal: AbortSignal): Promise<Buffer> {
      return download(authorize(input, hosts), signal);
    }
  });
}
