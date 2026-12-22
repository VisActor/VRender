import { transferableAbortController } from 'util';
import https from 'https';
import { Resolver } from 'dns/promises';
import { execFileSync } from 'child_process';
import { once } from 'events';
import { mkdtempSync, readFileSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { createCanvas } from 'canvas';
import { createHttpsImageSource } from '../../../src/node/image-source';

// Jest 26 omits the non-enumerable AbortController global.
Object.assign(globalThis, { AbortController: transferableAbortController().constructor });

test('real TLS uses the approved identity, never resolves again and rejects the wrong certificate', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'vrender-image-'));
  const key = join(dir, 'key.pem');
  const cert = join(dir, 'cert.pem');
  const host = 'assets.example.test';
  const bytes = createCanvas(1, 1).toBuffer();
  const requests: string[][] = [];
  const lookup = jest.fn(() => {
    throw new Error('Unexpected DNS lookup');
  });
  let server: https.Server;
  try {
    // An ephemeral certificate with DNS SAN only cannot authenticate the loopback IP.
    execFileSync(
      'openssl',
      [
        'req',
        '-newkey',
        'rsa:2048',
        '-nodes',
        '-x509',
        '-days',
        '1',
        '-subj',
        '/CN=' + host,
        '-addext',
        'subjectAltName=DNS:' + host,
        '-keyout',
        key,
        '-out',
        cert
      ],
      { stdio: 'ignore' }
    );
    const ca = readFileSync(cert);
    server = https.createServer({ key: readFileSync(key), cert: ca }, (req, res) => {
      requests.push([req.headers.host, (req.socket as any).servername, req.url, req.socket.localAddress]);
      res.writeHead(200, { 'Content-Type': 'image/png' });
      res.end(bytes);
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const { port } = server.address() as { port: number };
    const resolve4 = jest.spyOn(Resolver.prototype, 'resolve4').mockResolvedValue(['8.8.8.8'] as any);
    jest.spyOn(Resolver.prototype, 'resolve6').mockResolvedValue([]);
    const request = https.request;
    const destinations: string[] = [];
    // Map the verified address to the fixture only at the socket boundary. No production exceptions.
    jest.spyOn(https, 'request').mockImplementation(((options: https.RequestOptions, callback: any) => {
      destinations.push(options.hostname);
      return request({ ...options, hostname: '127.0.0.1', port, lookup, ca }, callback);
    }) as any);
    const remote = createHttpsImageSource({ hosts: [host, 'other.example.test'] });
    const signal = new AbortController().signal;
    await expect(remote.read('https://' + host + '/logo?q=1', signal)).resolves.toEqual(bytes);
    await expect(remote.read('https://other.example.test/logo', signal)).rejects.toMatchObject({
      code: 'ERR_TLS_CERT_ALTNAME_INVALID'
    });
    resolve4.mockResolvedValue(['127.0.0.1'] as any);
    await expect(remote.read('https://' + host + '/logo?q=1', signal)).rejects.toThrow();
    expect(destinations).toEqual(['8.8.8.8', '8.8.8.8']);
    expect(lookup).not.toHaveBeenCalled();
    expect(requests).toEqual([[host, host, '/logo?q=1', '127.0.0.1']]);
  } finally {
    jest.restoreAllMocks();
    if (server?.listening) {
      await new Promise<void>(resolve => server.close(() => resolve()));
    }
    rmSync(dir, { recursive: true, force: true });
  }
});
