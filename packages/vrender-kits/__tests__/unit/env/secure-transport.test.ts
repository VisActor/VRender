import { transferableAbortController } from 'util';
import https from 'https';
import { Resolver } from 'dns/promises';
import { EventEmitter } from 'events';
import { PassThrough } from 'stream';
import { createHttpsImageSource } from '../../../src/node/image-source';
import { NodeEnvContribution } from '../../../src/env/contributions/node-contribution';
import { MAX_BYTES } from '../../../src/env/contributions/raster';

// Jest 26 omits non-enumerable Node globals from its VM.
Object.assign(globalThis, { AbortController: transferableAbortController().constructor });

const host = 'assets.example.test';
const url = 'https://' + host + '/logo.png?q=1';
const public4 = '8.8.8.8';
const public6 = '2606:4700:4700::1111';
const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFgAI/evF+WQAAAABJRU5ErkJggg==',
  'base64'
);
const denied = { loadState: 'fail', data: null as null };

/** Model a raw IncomingMessage without opening a network connection. */
function response(statusCode = 200, headers: Record<string, string> = {}, chunks = [png], complete = true) {
  const values = { 'content-type': 'image/png', ...headers };
  const body = Object.assign(new PassThrough(), {
    headers: values,
    rawHeaders: Object.entries(values).flat(),
    statusCode,
    complete
  });
  chunks.forEach(chunk => body.write(chunk));
  body.end();
  return body;
}

describe('Node HTTPS image transport', () => {
  const env = new NodeEnvContribution();
  const decode = jest.fn(async (_bytes: Buffer) => ({ width: 1 }));
  let a: jest.SpyInstance;
  let aaaa: jest.SpyInstance;
  let send: jest.SpyInstance;
  let incoming: ReturnType<typeof response>;

  /** Capture an explicit server configuration without touching the shared global. */
  function configure(hosts: string[]) {
    env.configure(
      { env: 'node', setActiveEnvContribution: jest.fn() } as any,
      { loadImage: decode, remoteImages: createHttpsImageSource({ hosts }) } as any
    );
  }

  beforeEach(() => {
    configure([host]);
    decode.mockClear();
    a = jest.spyOn(Resolver.prototype, 'resolve4').mockResolvedValue([public4] as any);
    aaaa = jest.spyOn(Resolver.prototype, 'resolve6').mockResolvedValue([public6] as any);
    incoming = response();
    send = jest
      .spyOn(https, 'request')
      .mockImplementation(((_options: any, receive: any) =>
        Object.assign(new EventEmitter(), { end: () => receive(incoming) })) as any);
  });

  afterEach(() => {
    env.release();
    incoming?.destroy();
    jest.restoreAllMocks();
    jest.useRealTimers();
  });

  test.each(['*.example.test', '127.0.0.1', '127.1', '[::1]', 'assets.example.test.', 'host/path', 'a:b', ''])(
    'rejects invalid allowlist entry %s',
    name => {
      expect(() => configure([name])).toThrow();
    }
  );

  test.each([
    'http://' + host,
    'https://other.' + host,
    'https://' + host + '.evil.test',
    'https://' + host + ':8443',
    'https://u:p@' + host,
    'https://@' + host,
    'https://' + host + '.',
    'https://127.0.0.1',
    'https://[::1]',
    'file:///logo.png',
    './logo.png',
    '//' + host,
    url + '\n',
    url + '\\foo',
    url + '\0',
    url + 'x'.repeat(8192)
  ])('rejects unauthorized URL %# before DNS', async source => {
    await expect(env.loadImage(source)).resolves.toEqual(denied);
    expect(a).not.toHaveBeenCalled();
    expect(aaaa).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
    expect(decode).not.toHaveBeenCalled();
  });

  test('only trusted configuration can grant access', async () => {
    const hosts: string[] = [];
    configure(hosts);
    hosts.push(host);
    await expect(env.loadImage(url)).resolves.toEqual(denied);
    expect(a).not.toHaveBeenCalled();
  });

  test.each([
    '0.0.0.0',
    '10.0.0.1',
    '100.64.0.1',
    '127.0.0.1',
    '169.254.169.254',
    '172.31.255.255',
    '192.168.1.1',
    '192.0.2.1',
    '198.18.0.1',
    '203.0.113.1',
    '224.0.0.1',
    '240.0.0.1',
    '255.255.255.255',
    '::',
    '::1',
    'fe80::1',
    'fc00::1',
    'ff02::1',
    '2001:db8::1',
    '3fff::1',
    '3ffe::1',
    '2002::1',
    '64:ff9b::1',
    '::ffff:8.8.8.8',
    '::ffff:808:808',
    '::ffff:127.0.0.1',
    public6 + '%en0',
    'invalid'
  ])('refuses the whole answer containing %s', async ip => {
    if (ip.includes(':')) {
      aaaa.mockResolvedValue([public6, ip]);
    } else {
      a.mockResolvedValue([ip, public4]);
    }
    await expect(env.loadImage(url)).resolves.toEqual(denied);
    expect(send).not.toHaveBeenCalled();
    expect(decode).not.toHaveBeenCalled();
  });

  test.each(['ENOTFOUND', 'ESERVFAIL', 'ETIMEOUT', 'ECANCELLED'])('fails closed on AAAA %s', async code => {
    aaaa.mockRejectedValue({ code });
    await expect(env.loadImage(url)).resolves.toEqual(denied);
    expect(send).not.toHaveBeenCalled();
  });

  test('rejects an empty combined result and mismatched families', async () => {
    a.mockResolvedValue([]);
    aaaa.mockRejectedValue({ code: 'ENODATA' });
    await expect(env.loadImage(url)).resolves.toEqual(denied);
    a.mockResolvedValue([public6]);
    await expect(env.loadImage(url)).resolves.toEqual(denied);
    expect(send).not.toHaveBeenCalled();
  });

  test.each([4, 6])('pins IPv%s after both queries, preserving HTTP and TLS identities', async family => {
    (family === 4 ? aaaa : a).mockRejectedValue({ code: 'ENODATA' });
    await expect(env.loadImage(url + '#fragment')).resolves.toMatchObject({ loadState: 'success' });
    expect(a).toHaveBeenCalledWith(host);
    expect(aaaa).toHaveBeenCalledWith(host);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0][0]).toMatchObject({
      hostname: family === 4 ? public4 : public6,
      family,
      port: 443,
      headers: { Host: host },
      path: '/logo.png?q=1',
      servername: host,
      rejectUnauthorized: true,
      agent: false,
      autoSelectFamily: false
    });
    expect(decode).toHaveBeenCalledWith(png);
    a.mockResolvedValue(['10.0.0.1']);
    await expect(env.loadImage(url)).resolves.toEqual(denied);
    expect(send).toHaveBeenCalledTimes(1);
  });

  test('does not start on a partial DNS answer or after a deadline', async () => {
    jest.useFakeTimers();
    let finish: (values: string[]) => void;
    aaaa.mockReturnValue(new Promise(resolve => (finish = resolve)));
    const cancel = jest.spyOn(Resolver.prototype, 'cancel');
    const loading = env.loadImage(url);
    await Promise.resolve();
    expect(send).not.toHaveBeenCalled();
    jest.advanceTimersByTime(5000);
    await expect(loading).resolves.toEqual(denied);
    finish([public6]);
    await Promise.resolve();
    expect(cancel).toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });

  test('aborts a stalled request even after the headers have arrived', async () => {
    jest.useFakeTimers();
    const stalled = Object.assign(new PassThrough(), {
      headers: incoming.headers,
      rawHeaders: incoming.rawHeaders,
      statusCode: 200
    });
    let started: () => void;
    const start = new Promise<void>(resolve => (started = resolve));
    send.mockImplementation((options, receive) =>
      Object.assign(new EventEmitter(), {
        end: () => {
          options.signal.addEventListener('abort', () => stalled.destroy());
          receive(stalled);
          stalled.write(png);
          started();
        }
      })
    );
    const loading = env.loadImage(url);
    await start;
    jest.advanceTimersByTime(5000);
    await expect(loading).resolves.toEqual(denied);
    expect(send.mock.calls[0][0].signal.aborted).toBe(true);
    expect(stalled.destroyed).toBe(true);
    expect(decode).not.toHaveBeenCalled();
  });

  test('rejects redirects, bad headers, spoofed bytes, truncation and excess body bytes', async () => {
    const duplicate = response();
    duplicate.rawHeaders.push('Content-Type', 'image/jpeg');
    for (incoming of [
      response(301, { location: url }),
      response(307, { location: url }),
      response(404),
      response(200, { 'content-type': '' }),
      duplicate,
      response(200, { 'content-type': 'text/plain' }),
      response(200, { 'content-type': 'image/svg+xml' }),
      response(200, { 'content-type': 'image/jpeg' }),
      response(200, { 'content-encoding': 'gzip' }),
      response(200, {}, []),
      response(200, {}, [png], false),
      response(200, { 'content-length': '1' }),
      response(200, { 'content-length': String(MAX_BYTES + 1) }),
      response(200, {}, [png, Buffer.alloc(MAX_BYTES - png.length + 1)])
    ]) {
      send.mockClear();
      await expect(env.loadImage(url)).resolves.toEqual(denied);
      expect(send).toHaveBeenCalledTimes(1);
      expect(incoming.destroyed).toBe(true);
    }
    expect(decode).not.toHaveBeenCalled();
  });

  test('accepts exactly the byte limit and a MIME parameter', async () => {
    incoming = response(200, { 'content-type': 'Image/PNG; x=1', 'content-length': String(MAX_BYTES) }, [
      png,
      Buffer.alloc(MAX_BYTES - png.length)
    ]);
    await expect(env.loadImage(url)).resolves.toMatchObject({ loadState: 'success' });
    expect(decode.mock.calls[0][0].length).toBe(MAX_BYTES);
  });
});
