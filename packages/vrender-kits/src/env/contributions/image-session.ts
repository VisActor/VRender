import type { IImageSession } from '@visactor/vrender-core';
import { dataImage, rasterize, isImageBuffer } from './raster';

export interface NodeImageServices {
  loadImage: (bytes: Uint8Array) => Promise<HTMLImageElement>;
  remoteImages?: {
    key: (source: string) => string;
    read: (source: string, signal: AbortSignal) => Promise<Uint8Array>;
  };
  Resvg?: any;
}

/** Capture trusted services once per stage, independent of subsequent environment switches. */
export function createImageSession(services: NodeImageServices): IImageSession {
  const { loadImage, remoteImages, Resvg } = services ?? {};
  const pending = new Map<string, Promise<HTMLImageElement | null>>();
  let controller: AbortController | undefined;
  let closed = false;
  const waiting: (() => void)[] = [];
  let active = 0;

  /** Keep the existing ten-request concurrency bound and wake waiting work on cancellation. */
  async function run(source: string, svg: boolean) {
    if (active >= 10) {
      await new Promise<void>(resolve => waiting.push(resolve));
    }
    if (closed) {
      return null;
    }
    active++;
    try {
      const bytes = svg
        ? rasterize(source, Resvg)
        : source.startsWith('data:')
        ? dataImage(source)
        : await remoteImages.read(source, (controller ??= new AbortController()).signal);
      if (closed || !isImageBuffer(bytes)) {
        return null;
      }
      // This is the only call to the host decoder. No URL or file path can reach it.
      const decoded = await loadImage(bytes);
      return closed ? null : decoded ?? null;
    } catch {
      return null;
    } finally {
      active--;
      waiting.shift()?.();
    }
  }

  return {
    /** Coalesce only in-flight work and evict both successes and failures. */
    async load(source, svg) {
      if (closed || !loadImage || typeof source !== 'string') {
        return null;
      }
      let key: string;
      try {
        key = svg ? 'svg:' + source : source.startsWith('data:') ? source : remoteImages.key(source);
      } catch {
        return null;
      }
      const existing = pending.get(key);
      if (existing) {
        return existing;
      }
      const request = run(source, svg);
      pending.set(key, request);
      try {
        return await request;
      } finally {
        pending.delete(key);
      }
    },
    /** Cancel active downloads and settle every queued consumer. */
    release() {
      closed = true;
      controller?.abort();
      waiting.splice(0).forEach(wake => wake());
      pending.clear();
    }
  };
}
