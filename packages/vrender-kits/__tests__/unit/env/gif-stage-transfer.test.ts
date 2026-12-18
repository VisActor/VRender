import type { IAnimate, IGlobal, IStage } from '@visactor/vrender-core';
import { ResourceLoader } from '@visactor/vrender-core';
import { application } from '@visactor/vrender-core/application';
import { GifImage } from '../../../src/graphic/gif-image';

const url = 'https://assets.example.test/animated.gif';
const bytes = Uint8Array.from(Buffer.from('R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==', 'base64')).buffer;
const response = { loadState: 'success' as const, data: bytes };

/** Keep decoding real while replacing the network, canvas and animation scheduler. */
function browserOwner() {
  return {
    env: 'browser' as const,
    loadArrayBuffer: jest.fn(async (_url: string) => response),
    createCanvas: jest.fn(() => ({ getContext: jest.fn() }))
  };
}

/** Drain the loader and decoder promise chain. */
function settle() {
  return new Promise(resolve => setImmediate(resolve));
}

describe('GIF loading across stage environments', () => {
  const previous = application.global;
  let browser: ReturnType<typeof browserOwner>;
  let destination: IStage;
  let node: IStage;
  let file: jest.SpyInstance;

  beforeEach(() => {
    application.global = { env: 'node', loadArrayBuffer: jest.fn(), createCanvas: jest.fn() } as unknown as IGlobal;
    browser = browserOwner();
    destination = { window: { global: browser } } as unknown as IStage;
    node = { imageSession: { load: jest.fn(), release: jest.fn() } } as unknown as IStage;
    file = jest.spyOn(ResourceLoader, 'GetFile');
    GifImage.prototype.animate = jest.fn(
      () =>
        ({
          to: jest.fn().mockReturnThis(),
          loop: jest.fn(),
          stop: jest.fn()
        } as unknown as IAnimate)
    );
  });

  afterEach(() => {
    application.global = previous;
    (ResourceLoader as any).cache.clear();
    delete GifImage.prototype.animate;
    jest.restoreAllMocks();
  });

  test.each(['first attach', 'direct', 'detach', 'fast detach'])('resumes the current URL on %s', async route => {
    const gif = new GifImage({ gifImage: url });
    if (route !== 'first attach') {
      gif.setStage(node);
      gif.setAttribute('gifImage', url + '?old');
      if (route === 'detach') {
        gif.setStage(null);
      } else if (route === 'fast detach') {
        gif.detachStageForRelease();
      }
    }
    const current = route === 'first attach' ? url : url + '?current';
    if (current !== url) {
      gif.setAttributes({ gifImage: current });
    }
    expect(browser.loadArrayBuffer).not.toHaveBeenCalled();
    gif.setStage(destination);
    gif.setStage(destination);
    await settle();
    expect(browser.loadArrayBuffer.mock.calls).toEqual([[current]]);
    expect(browser.createCanvas).toHaveBeenCalledTimes(2);
    expect(gif.loadedFrames).toHaveLength(1);
    expect(gif.playing).toBe(true);
    expect(file).not.toHaveBeenCalled();
    expect(application.global.loadArrayBuffer).not.toHaveBeenCalled();
    expect(application.global.createCanvas).not.toHaveBeenCalled();
    expect(node.imageSession.load).not.toHaveBeenCalled();
  });

  test('drops a late browser response in Node and resumes only through the new browser owner', async () => {
    let finish: (value: typeof response) => void;
    browser.loadArrayBuffer.mockImplementationOnce(() => new Promise(resolve => (finish = resolve)));
    const gif = new GifImage({ gifImage: url });
    gif.setStage(destination);
    expect(browser.loadArrayBuffer).toHaveBeenCalledTimes(1);
    gif.setStage(node);
    application.global = browser as unknown as IGlobal;
    gif.setAttribute('gifImage', url + '?next');
    finish(response);
    await settle();
    expect(gif.loadedFrames).toBeUndefined();
    expect(browser.createCanvas).not.toHaveBeenCalled();
    expect(browser.loadArrayBuffer).toHaveBeenCalledTimes(1);
    expect(file).not.toHaveBeenCalled();
    const next = browserOwner();
    gif.setStage({ window: { global: next } } as unknown as IStage);
    await settle();
    expect(next.loadArrayBuffer.mock.calls).toEqual([[url + '?next']]);
    expect(gif.loadedFrames).toHaveLength(1);
  });

  test('ignores superseded responses even after the original URL is restored', async () => {
    let finish: (value: typeof response) => void;
    browser.loadArrayBuffer.mockImplementationOnce(() => new Promise(resolve => (finish = resolve)));
    const gif = new GifImage({ gifImage: url });
    gif.setStage(destination);
    gif.setAttribute('gifImage', url + '?other');
    gif.setAttributes({ gifImage: url });
    await settle();
    expect(browser.loadArrayBuffer).toHaveBeenCalledTimes(3);
    expect(gif.animate).toHaveBeenCalledTimes(1);
    finish(response);
    await settle();
    expect(gif.animate).toHaveBeenCalledTimes(1);
  });

  test('stops the old animation and discards browser frames when moving to Node', async () => {
    const gif = new GifImage({ gifImage: url });
    gif.setStage(destination);
    await settle();
    const animation = (gif.animate as jest.Mock).mock.results[0].value;
    gif.setStage(node);
    expect(animation.stop).toHaveBeenCalledTimes(1);
    expect(gif.playing).toBe(false);
    expect(gif.loadedFrames).toBeUndefined();
    expect(gif.gifCanvas).toBeUndefined();
    expect(node.imageSession.load).not.toHaveBeenCalled();
    gif.setStage(destination);
    await settle();
    expect(gif.playing).toBe(true);
    expect(gif.animate).toHaveBeenCalledTimes(2);
  });

  test.each(['clear', 'detach', 'release'])('does not start a pending animation after %s', async action => {
    const gif = new GifImage({ gifImage: url });
    gif.setStage(destination);
    expect(browser.loadArrayBuffer).toHaveBeenCalledTimes(1);
    if (action === 'clear') {
      gif.setAttributes({ gifImage: undefined });
    } else if (action === 'detach') {
      gif.setStage(null);
    } else {
      gif.release();
    }
    await settle();
    expect(gif.animate).not.toHaveBeenCalled();
    expect(browser.createCanvas).not.toHaveBeenCalled();
  });

  test('restarts a pending browser GIF after fast removal and reattachment to the same owner', async () => {
    const gif = new GifImage({ gifImage: url });
    gif.setStage(destination);
    gif.detachStageForRelease();
    await settle();
    expect(gif.animate).not.toHaveBeenCalled();
    gif.setStage(destination);
    await settle();
    expect(browser.loadArrayBuffer).toHaveBeenCalledTimes(2);
    expect(gif.loadedFrames).toHaveLength(1);
    expect(gif.animate).toHaveBeenCalledTimes(1);
  });

  test('respects a Node window even without an image session when the global is a browser', () => {
    const gif = new GifImage({ gifImage: url });
    const owner = application.global;
    application.global = browser as unknown as IGlobal;
    gif.setStage({ window: { global: owner } } as unknown as IStage);
    gif.setAttribute('gifImage', url + '?other');
    expect(owner.loadArrayBuffer).not.toHaveBeenCalled();
    expect(browser.loadArrayBuffer).not.toHaveBeenCalled();
    expect(file).not.toHaveBeenCalled();
  });

  test('keeps the legacy browser cache and does not replay an eager load on attachment', async () => {
    application.global = browser as unknown as IGlobal;
    const gif = new GifImage({ gifImage: url });
    gif.setStage(destination);
    await settle();
    expect(file).toHaveBeenCalledTimes(1);
    expect(browser.loadArrayBuffer).toHaveBeenCalledTimes(1);
    expect(gif.loadedFrames).toHaveLength(1);
  });

  test('decodes local GIF bytes without a network request or a second animation on attachment', () => {
    application.global = browser as unknown as IGlobal;
    const gif = new GifImage({ gifImage: bytes });
    gif.setStage(destination);
    expect(gif.loadedFrames).toHaveLength(1);
    expect(gif.animate).toHaveBeenCalledTimes(1);
    expect(browser.loadArrayBuffer).not.toHaveBeenCalled();
    expect(file).not.toHaveBeenCalled();
  });
});
