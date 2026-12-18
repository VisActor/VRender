import { Group, Image } from '../../src';
import type { IGlobal, IStage } from '../../src/interface';
import { application } from '../../src/application';
import { ResourceLoader } from '../../src/resource-loader/loader';

const url = 'https://assets.example.test/photo.png';
const svg = '<svg width="1" height="1"></svg>';

/** Let the real ResourceLoader dispatch its queued browser requests. */
function flushImages() {
  return new Promise(resolve => setTimeout(resolve, 0));
}

/** Use distinct decoded objects to detect accidental reuse across environments. */
function browserLoader() {
  const data = document.createElement('img');
  const load = async () => ({ loadState: 'success' as const, data });
  return { env: 'browser' as const, loadImage: jest.fn(load), loadSvg: jest.fn(load), data };
}

describe('image ownership across Node and browser stages', () => {
  const original = application.global;
  let browser: ReturnType<typeof browserLoader>;
  let destination: IStage;
  let node: IStage;
  let decoded: HTMLImageElement;

  beforeEach(() => {
    browser = browserLoader();
    decoded = document.createElement('img');
    node = {
      imageSession: { load: jest.fn(async () => decoded), release: jest.fn() },
      renderNextFrame: jest.fn()
    } as unknown as IStage;
    destination = { renderNextFrame: jest.fn() } as unknown as IStage;
    application.global = { env: 'node' } as IGlobal;
  });

  afterEach(async () => {
    await flushImages();
    application.global = original;
    (ResourceLoader as any).cache.clear();
    jest.restoreAllMocks();
  });

  describe.each(['Image', 'Group background'])('%s', kind => {
    test.each(['direct', 'detach', 'fast detach'])('reloads in the browser after %s', async route => {
      const mark = kind === 'Image' ? new Image({ image: url }) : new Group({ background: url });
      mark.setStage(node);
      await flushImages();
      expect(mark.resources.get(url).data).toBe(decoded);
      if (route !== 'direct') {
        if (route === 'detach') {
          mark.setStage(null);
        } else {
          mark.detachStageForRelease();
        }
        expect(mark.resources.get(url).data).toBeUndefined();
        expect(node.imageSession.load).toHaveBeenCalledTimes(1);
      }

      application.global = browser as unknown as IGlobal;
      mark.setStage(destination);
      await flushImages();
      expect(browser.loadImage).toHaveBeenCalledTimes(1);
      expect(browser.loadImage).toHaveBeenCalledWith(url);
      expect(mark.resources.get(url).state).toBe('success');
      expect(mark.resources.get(url).data).toBe(browser.data);
      if (mark instanceof Image) {
        expect(mark.getImageElement()).toBe(browser.data);
      }
      expect(destination.renderNextFrame).toHaveBeenCalledTimes(1);
    });
  });

  describe.each(['direct', 'detach', 'fast detach'])('replaced sources on %s transfer', route => {
    test.each(['image', 'background'])('requests only the current %s in the next Node session', async key => {
      const mark = key === 'image' ? new Image({ image: url }) : new Group({ background: url });
      mark.setStage(node);
      mark.setAttribute(key, url + '?second');
      const current = url + '?current';
      mark.setAttributes({ [key]: current });
      await flushImages();
      if (route === 'detach') {
        mark.setStage(null);
      } else if (route === 'fast detach') {
        mark.detachStageForRelease();
      }
      const load = jest.fn(async () => browser.data);
      destination = { ...destination, imageSession: { load, release: jest.fn() } };
      mark.setStage(destination);
      await flushImages();
      expect(load.mock.calls).toEqual([[current, false]]);
      expect(mark.resources.get(current).data).toBe(browser.data);
      expect(destination.renderNextFrame).toHaveBeenCalledTimes(1);
    });
  });

  test('keeps shared backgrounds, inline SVG and external textures while dropping replaced sources', async () => {
    const texture = url + '?texture';
    const mark = new Image({ image: url, background: { background: url }, texture });
    mark.setStage(node);
    mark.setAttribute('image', svg);
    await flushImages();
    destination.window = { global: browser } as unknown as IStage['window'];
    mark.setStage(destination);
    await flushImages();
    expect(browser.loadImage.mock.calls).toEqual([[url], [texture]]);
    expect(browser.loadSvg.mock.calls).toEqual([[svg]]);
    mark.setAttributes({ background: { background: texture }, texture: 'circle', image: texture });
    const load = jest.fn(async () => decoded);
    node.imageSession.load = load;
    mark.setStage(node);
    await flushImages();
    expect(load.mock.calls).toEqual([[texture, false]]);
    expect(mark.getImageElement()).toBe(decoded);
  });

  test('skips superseded deferred URLs and cleared backgrounds on first browser attachment', async () => {
    const mark = new Image({ image: url, background: url + '?background', texture: url + '?texture' });
    mark.setAttributes({ image: svg, background: 'red', texture: 'circle' });
    application.global = browser as unknown as IGlobal;
    mark.setStage(destination);
    await flushImages();
    expect(browser.loadImage).not.toHaveBeenCalled();
    expect(browser.loadSvg.mock.calls).toEqual([[svg]]);
    expect(mark.getImageElement()).toBe(browser.data);
  });

  test('resumes inline SVG on first browser attachment after construction in Node', async () => {
    const mark = new Image({ image: svg });
    application.global = browser as unknown as IGlobal;
    mark.setStage(destination);
    await flushImages();
    expect(browser.loadSvg).toHaveBeenCalledWith(svg);
    expect(browser.loadImage).not.toHaveBeenCalled();
    expect(mark.getImageElement()).toBe(browser.data);
  });

  test('uses the destination browser app even if the legacy global is still Node', async () => {
    const mark = new Image({ image: url });
    mark.setStage(node);
    await flushImages();
    destination.window = { global: browser } as unknown as IStage['window'];
    mark.setStage(destination);
    await flushImages();
    expect(browser.loadImage).toHaveBeenCalledTimes(1);
    expect(mark.getImageElement()).toBe(browser.data);
  });

  test.each(['success', 'failure'])('ignores late Node %s after browser attachment', async outcome => {
    let finish: (value: HTMLImageElement | null) => void;
    node.imageSession.load = () => new Promise(resolve => (finish = resolve));
    const mark = new Image({ image: url });
    mark.setStage(node);
    mark.setStage(null);
    application.global = browser as unknown as IGlobal;
    mark.setStage(destination);
    await flushImages();
    expect(mark.getImageElement()).toBe(browser.data);
    finish(outcome === 'success' ? decoded : null);
    await flushImages();
    expect(mark.getImageElement()).toBe(browser.data);
    expect(destination.renderNextFrame).toHaveBeenCalledTimes(1);
  });

  test.each([url, svg])('ignores a browser response after returning to a denied Node stage (%s)', async source => {
    let finish: (result: { loadState: 'success'; data: HTMLImageElement }) => void;
    const load = source === svg ? browser.loadSvg : browser.loadImage;
    load.mockImplementationOnce(() => new Promise(resolve => (finish = resolve)));
    const mark = new Image({ image: source });
    mark.setStage(node);
    await flushImages();
    application.global = browser as unknown as IGlobal;
    mark.setStage(destination);
    await flushImages();
    expect(load).toHaveBeenCalledTimes(1);
    const denied = {
      imageSession: { load: jest.fn(async () => null as null) },
      renderNextFrame: jest.fn()
    } as unknown as IStage;
    mark.setStage(denied);
    await flushImages();
    expect(mark.resources.get(source).state).toBe('fail');
    finish({ loadState: 'success', data: browser.data });
    await flushImages();
    expect(mark.resources.get(source).state).toBe('fail');
    expect(mark.getImageElement()).toBeNull();
    expect(denied.renderNextFrame).not.toHaveBeenCalled();
  });

  test('reloads a removed subtree through the browser cache without reusing Node data', async () => {
    const parent = new Group({});
    const child = new Group({ background: url });
    const image = new Image({ image: url });
    child.add(image);
    parent.setStage(node);
    parent.add(child);
    await flushImages();
    expect(image.getImageElement()).toBe(decoded);
    expect(child.resources.get(url).data).toBe(decoded);
    parent.removeChild(child);
    expect(image.getImageElement()).toBeNull();
    expect(child.resources.get(url).data).toBeUndefined();
    application.global = browser as unknown as IGlobal;
    const target = new Group({});
    target.setStage(destination);
    target.add(child);
    await flushImages();
    expect(browser.loadImage).toHaveBeenCalledTimes(1);
    expect(child.resources.get(url).data).toBe(browser.data);
    expect(image.getImageElement()).toBe(browser.data);
  });

  test('marks failed browser loads as failed without restoring old Node bytes', async () => {
    const mark = new Image({ image: url });
    mark.setStage(node);
    await flushImages();
    mark.failCallback = jest.fn();
    application.global = {
      env: 'browser',
      loadImage: async () => ({ loadState: 'fail', data: null as null })
    } as unknown as IGlobal;
    mark.setStage(destination);
    await flushImages();
    expect(mark.resources.get(url).state).toBe('fail');
    expect(mark.getImageElement()).toBeNull();
    expect(mark.failCallback).toHaveBeenCalledTimes(1);
  });

  test.each([true, false])(
    'keeps detached Node resources pending when an old browser request settles (success=%s)',
    async success => {
      application.global = browser as unknown as IGlobal;
      let finish: (result: { loadState: string; data: HTMLImageElement | null }) => void;
      const pending = new Promise<{ loadState: string; data: HTMLImageElement | null }>(resolve => (finish = resolve));
      application.global.loadImage = jest.fn(() => pending) as IGlobal['loadImage'];
      const mark = new Image({ image: url });
      mark.setStage(destination);
      await flushImages();
      expect(application.global.loadImage).toHaveBeenCalledTimes(1);
      mark.setStage(node);
      await flushImages();
      expect(mark.getImageElement()).toBe(decoded);
      mark.setStage(null);
      finish({ loadState: success ? 'success' : 'fail', data: success ? browser.data : null });
      await flushImages();
      expect(mark.resources.get(url).state).toBe('init');
      expect(mark.resources.get(url).data).toBeUndefined();
      mark.setStage(node);
      await flushImages();
      expect(mark.getImageElement()).toBe(decoded);
      expect(node.imageSession.load).toHaveBeenCalledTimes(2);
    }
  );

  test('does not restart ordinary browser requests or reload object sources', async () => {
    application.global = browser as unknown as IGlobal;
    const mark = new Image({ image: url });
    mark.setStage(destination);
    await flushImages();
    mark.setStage(null);
    mark.setStage({ renderNextFrame: jest.fn() } as unknown as IStage);
    expect(mark.getImageElement()).toBe(browser.data);
    expect(browser.loadImage).toHaveBeenCalledTimes(1);
    const local = new Image({ image: decoded });
    local.setStage(node);
    local.setStage(destination);
    expect(local.getImageElement()).toBe(decoded);
    expect(node.imageSession.load).not.toHaveBeenCalled();
  });
});
