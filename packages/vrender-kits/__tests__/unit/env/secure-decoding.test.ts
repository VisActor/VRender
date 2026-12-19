import { transferableAbortController } from 'util';
import { application } from '@visactor/vrender-core/application';
import { Image, ResourceLoader } from '@visactor/vrender-core';
import { Resvg } from '@resvg/resvg-js';
import { createCanvas, loadImage } from 'canvas';
import { NodeEnvContribution } from '../../../src/env/contributions/node-contribution';
import { GifImage } from '../../../src/graphic/gif-image';
import { MAX_BYTES } from '../../../src/env/contributions/raster';

// Jest 26 omits the non-enumerable AbortController global.
Object.assign(globalThis, { AbortController: transferableAbortController().constructor });
const canvas = createCanvas(2, 3);
const png = canvas.toBuffer('image/png');
const url = 'https://assets.example.test/logo.png';

/** Allow pending Stage callbacks to finish before observing the resource map. */
function settle() {
  return new Promise(resolve => setImmediate(resolve));
}

describe('Node image decoding and stage ownership', () => {
  const previous = application.global;
  const env = new NodeEnvContribution();
  const decode = jest.fn(loadImage);

  /** Create a real Node environment with test-owned remote services. */
  function configure(remoteImages?: unknown) {
    env.configure(
      { env: 'node', setActiveEnvContribution: jest.fn() } as any,
      { loadImage: decode, Resvg, remoteImages } as any
    );
  }

  beforeEach(() => {
    application.global = { env: 'node' } as any;
    decode.mockClear();
    configure();
  });
  afterEach(() => {
    env.release();
    application.global = previous;
    jest.restoreAllMocks();
  });

  test('denies remote images by default, including direct calls and paths', async () => {
    for (const input of [
      url,
      '/tmp/image.png',
      'file:///logo',
      'data:image/svg+xml;base64,AAAA',
      'data:image/png;base64,AA',
      'data:image/jpeg;base64,' + png.toString('base64'),
      {} as any
    ]) {
      await expect(env.loadImage(input)).resolves.toEqual({ loadState: 'fail', data: null });
    }
    expect(decode).not.toHaveBeenCalled();
  });

  test('decodes real PNG, JPEG and standalone SVG from bytes only', async () => {
    for (const type of ['image/png', 'image/jpeg'] as const) {
      const bytes = type === 'image/png' ? png : canvas.toBuffer('image/jpeg');
      const result = await env.loadImage('data:' + type + ';base64,' + bytes.toString('base64'));
      expect(result.data).toMatchObject({ width: 2, height: 3 });
    }
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="2" height="3"><path d="M0 0H2V3Z"/></svg>';
    await expect(env.loadSvg(svg)).resolves.toMatchObject({ loadState: 'success', data: { width: 2, height: 3 } });
    expect(decode).toHaveBeenCalledTimes(3);
    expect(decode.mock.calls.every(([value]) => Buffer.isBuffer(value))).toBe(true);
  });

  test('rejects oversized surfaces, malformed segments and nonlocal SVG before decoding', async () => {
    const huge = Buffer.from(png);
    huge.writeUInt32BE(99999, 16);
    for (const image of [
      'data:image/png;base64,' + huge.toString('base64'),
      'data:image/png;base64,' + Buffer.alloc(MAX_BYTES + 1).toString('base64'),
      'data:image/jpeg;base64,' + Buffer.from([255, 216, 255, 224, 0, 0]).toString('base64')
    ]) {
      await expect(env.loadImage(image)).resolves.toMatchObject({ loadState: 'fail' });
    }
    for (const child of [
      '<image href="x"/>',
      '<x:image/>',
      '<feImage/>',
      '<style/>',
      '<use xlink:href="file:///x"/>',
      '<!DOCTYPE svg>',
      '<?xml-stylesheet?>',
      '<rect fill="url(x)"/>'
    ]) {
      await expect(env.loadSvg('<svg width="1" height="1">' + child + '</svg>')).resolves.toMatchObject({
        loadState: 'fail'
      });
    }
    expect(decode).not.toHaveBeenCalled();
  });

  test('a failed decoder never falls back to a URL', async () => {
    configure({ key: String, read: async () => png });
    decode.mockRejectedValueOnce(new Error('bad image'));
    await expect(env.loadImage(url)).resolves.toEqual({ loadState: 'fail', data: null });
    expect(decode).toHaveBeenCalledTimes(1);
    expect(decode).toHaveBeenCalledWith(png);
  });

  test('isolates in-flight requests across stages and re-authorizes on reparenting', async () => {
    let finish: (bytes: Buffer) => void;
    const read = jest.fn(() => new Promise<Buffer>(resolve => (finish = resolve)));
    configure({ key: String, read });
    const allowed = { imageSession: env.createImageSession(), renderNextFrame: jest.fn() } as any;
    configure();
    const blocked = { imageSession: env.createImageSession(), renderNextFrame: jest.fn() } as any;
    const moved = new Image({ image: url });
    const kept = new Image({ image: url });
    expect(read).not.toHaveBeenCalled();
    moved.setStage(allowed);
    kept.setStage(allowed);
    moved.setStage(blocked);
    finish(png);
    await settle();
    expect(read).toHaveBeenCalledTimes(1);
    expect(moved.resources.get(url).state).toBe('fail');
    expect(moved.getImageElement()).toBeNull();
    expect(kept.getImageElement()).toMatchObject({ width: 2, height: 3 });
    kept.setStage(blocked);
    await settle();
    expect(kept.getImageElement()).toBeNull();
    expect(read).toHaveBeenCalledTimes(1);
    allowed.imageSession.release();
    blocked.imageSession.release();
  });

  test('release cancels active requests, drains the queue and rejects subsequent work', async () => {
    const read = jest.fn(
      (_source: string, signal: AbortSignal) =>
        new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(new Error('closed'))))
    );
    configure({ key: String, read });
    const session = env.createImageSession();
    const tasks = Array.from({ length: 13 }, (_, i) => session.load(url + i, false));
    expect(read).toHaveBeenCalledTimes(10);
    session.release();
    await expect(Promise.all(tasks)).resolves.toEqual(Array(13).fill(null));
    await expect(session.load(url, false)).resolves.toBeNull();
    expect(read).toHaveBeenCalledTimes(10);
    expect(decode).not.toHaveBeenCalled();
  });

  test('Node GIF attributes cannot fall through to the generic file loader', () => {
    const file = jest.spyOn(ResourceLoader, 'GetFile');
    const gif = new GifImage({ gifImage: url } as any);
    gif.setAttribute('gifImage', url + '?updated');
    expect(file).not.toHaveBeenCalled();
  });
});
