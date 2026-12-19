import {
  BaseEnvContribution,
  rafBasedSto,
  type EnvType,
  type ICreateCanvasParams,
  type IEnvContribution,
  type IGlobal
} from '@visactor/vrender-core';
import { createImageSession, type NodeImageServices } from './image-session';

type Canvas = any;

type NodePkg = NodeImageServices & {
  createCanvas: (width: number, height: number, type?: 'pdf' | 'svg') => Canvas;
  createImageData: (data: Uint8ClampedArray, width: number, height?: number) => ImageData;
};

// let last = 0;
// function nodeRequestAnimationFrame(callback: FrameRequestCallback) {
//   const now = Date.now();
//   const timeLeft = Math.max(0, 16 - (now - last));
//   const id = setTimeout(function () {
//     callback(now + timeLeft);
//   }, timeLeft);
//   last = now + timeLeft;
//   return id;
// }

export class NodeEnvContribution extends BaseEnvContribution implements IEnvContribution {
  type: EnvType = 'node';
  pkg: NodePkg;
  private directImages?: ReturnType<typeof createImageSession>;
  _lastTime: number = 0;
  supportEvent: boolean = false;

  configure(service: IGlobal, pkg: NodePkg) {
    if (service.env === this.type) {
      service.setActiveEnvContribution(this);
      this.directImages?.release();
      this.pkg = pkg;
      this.directImages = createImageSession(pkg);
    }
  }

  private getNodePackage(feature: string, requiredKey?: keyof NodePkg): NodePkg {
    if (!this.pkg || (requiredKey && typeof this.pkg[requiredKey] !== 'function')) {
      throw new Error(
        `Node env requires node-canvas package before ${feature}. ` +
          `Use vglobal.setEnv('node', CanvasPkg) before createNodeVRenderApp(), ` +
          `or createNodeVRenderApp({ envParams: CanvasPkg }).`
      );
    }
    return this.pkg;
  }

  /**
   * 获取动态canvas的数量，offscreenCanvas或者framebuffer
   */
  getDynamicCanvasCount(): number {
    return 0;
  }

  /**
   * 获取静态canvas的数量，纯粹canvas
   */
  getStaticCanvasCount(): number {
    return 999;
  }

  loadJson(url: string): Promise<{
    loadState: 'success' | 'fail';
    data: Record<string, unknown> | null;
  }> {
    const jsonPromise = fetch(url).then(data => data.json()) as Promise<any>; // ignore_security_alert
    jsonPromise
      .then(json => {
        return {
          data: json,
          state: 'success'
        };
      })
      .catch(() => {
        return {
          data: null,
          state: 'fail'
        };
      });
    return jsonPromise;
  }

  loadArrayBuffer(url: string): Promise<{
    loadState: 'success' | 'fail';
    data: ArrayBuffer | null;
  }> {
    const arrayBufferPromise = fetch(url).then(data => data.arrayBuffer()); // ignore_security_alert
    return arrayBufferPromise
      .then((arrayBuffer: ArrayBuffer) => {
        return {
          data: arrayBuffer,
          loadState: 'success' as const
        };
      })
      .catch(() => {
        return {
          data: null,
          loadState: 'fail'
        };
      });
  }

  /** Each Stage owns its queue even when multiple apps share this contribution. */
  createImageSession() {
    return createImageSession(this.pkg);
  }

  /** Preserve the public environment result contract for direct callers. */
  async loadImage(url: string) {
    const data = (await this.directImages?.load(url, false)) ?? null;
    return { loadState: data ? ('success' as const) : ('fail' as const), data };
  }

  /** Rasterize inline shapes without allowing references to external resources. */
  async loadSvg(svgStr: string) {
    const data = (await this.directImages?.load(svgStr, true)) ?? null;
    return { loadState: data ? ('success' as const) : ('fail' as const), data };
  }

  createCanvas(params: any): Canvas {
    const { createCanvas } = this.getNodePackage('createCanvas', 'createCanvas');
    const canvas = createCanvas(params.width, params.height);
    return canvas;
  }

  releaseCanvas(canvas: Canvas | any) {
    return;
  }

  getDevicePixelRatio(): number {
    return 1;
  }

  getRequestAnimationFrame(): (callback: FrameRequestCallback) => number {
    // return function (callback: FrameRequestCallback) {
    //   return setTimeout(callback, 1000 / 60, true);
    // } as any;
    return function (callback: FrameRequestCallback) {
      return rafBasedSto.call(callback);
    } as any;
  }

  getCancelAnimationFrame(): (h: number) => void {
    return (h: number) => {
      rafBasedSto.clear(h);
    };
  }

  addEventListener<K extends keyof DocumentEventMap>(
    type: K,
    listener: (this: Document, ev: DocumentEventMap[K]) => any,
    options?: boolean | AddEventListenerOptions | undefined
  ): void;
  addEventListener(
    type: string,
    listener: EventListenerOrEventListenerObject,
    options?: boolean | AddEventListenerOptions | undefined
  ): void;
  addEventListener(type: unknown, listener: unknown, options?: unknown): void {
    return;
  }

  removeEventListener<K extends keyof DocumentEventMap>(
    type: K,
    listener: (this: Document, ev: DocumentEventMap[K]) => any,
    options?: boolean | EventListenerOptions | undefined
  ): void;
  removeEventListener(
    type: string,
    listener: EventListenerOrEventListenerObject,
    options?: boolean | EventListenerOptions | undefined
  ): void;
  removeEventListener(type: unknown, listener: unknown, options?: unknown): void {
    return;
  }

  getElementById(str: string): HTMLElement | null {
    return null;
  }

  getRootElement(): HTMLElement | null {
    return null;
  }

  dispatchEvent(event: any): boolean {
    return;
  }

  /** Stop direct environment requests when the environment is replaced. */
  release(...params: any): void {
    this.directImages?.release();
  }

  createOffscreenCanvas(params: ICreateCanvasParams) {
    return;
  }
}
