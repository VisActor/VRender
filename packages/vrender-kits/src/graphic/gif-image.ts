import type { IAnimate, IGlobal, ISetAttributeContext, IStage } from '@visactor/vrender-core';
import { isNodeEnv } from '@visactor/vrender-core/env';
import { application } from '@visactor/vrender-core/application';
import { Image, ResourceLoader } from '@visactor/vrender-core';
import { isString } from '@visactor/vutils';
import type { ParsedFrame } from 'gifuct-js';
import { decompressFrames, parseGIF } from 'gifuct-js';
import type { IGifImage, IGifImageGraphicAttribute } from '../interface/gif-image';
import { GIFIMAGE_NUMBER_TYPE } from './constants';

export class GifImage extends Image implements IGifImage {
  type: any = 'gif-image';
  declare attribute: IGifImageGraphicAttribute;

  frameImageData?: ImageData;
  tempCanvas?: HTMLCanvasElement;
  tempCtx?: CanvasRenderingContext2D;
  gifCanvas?: HTMLCanvasElement;
  gifCtx?: CanvasRenderingContext2D;
  loadedFrames?: ParsedFrame[];
  frameIndex?: number;
  playing?: boolean;
  lastTime?: number;

  private gifRequest?: { source: string; owner: IGlobal };
  private gifAnimation?: IAnimate;

  constructor(params: IGifImageGraphicAttribute) {
    super(params);
    this.numberType = GIFIMAGE_NUMBER_TYPE;
    this.loadGif();
  }

  /** Resume deferred GIFs on attachment, including when the legacy global is still Node. */
  protected bindStageImages(previous?: IStage) {
    super.bindStageImages(previous);
    if (this.stage !== previous && isString(this.attribute.gifImage)) {
      if (this.stage) {
        this.loadGif();
      } else {
        this.clearGif();
      }
    }
  }

  /** Fast browser removal bypasses bindStageImages, so retire its request before reattachment. */
  detachStageForRelease() {
    if (this.gifRequest) {
      this.clearGif();
    }
    super.detachStageForRelease();
  }

  /** Invalidate pending callbacks and stop only the animation owned by this GIF. */
  private clearGif() {
    this.gifRequest = undefined;
    this.gifAnimation?.stop();
    this.gifAnimation = undefined;
    this.playing = false;
    this.loadedFrames = undefined;
    this.tempCanvas = undefined;
    this.gifCanvas = undefined;
    this.tempCtx = undefined;
    this.gifCtx = undefined;
    this.frameImageData = undefined;
  }

  /** Keep URL loading on the owning browser and never send GIF URLs to a Node file loader. */
  loadGif() {
    const source = this.attribute.gifImage;
    const owner = this.stage?.window?.global ?? application.global;
    if (isString(source)) {
      if (this.stage?.imageSession || owner?.env === 'node' || (owner?.env !== 'browser' && isNodeEnv())) {
        this.clearGif();
        return;
      }
      if (this.gifRequest?.source === source && this.gifRequest.owner === owner) {
        return;
      }
      this.clearGif();
      const request = { source, owner };
      this.gifRequest = request;
      const bytes =
        owner === application.global
          ? ResourceLoader.GetFile(source, 'arrayBuffer')
          : owner.loadArrayBuffer(source).then(result => result.data);
      bytes
        .then((res: ArrayBuffer) => {
          if (
            this.gifRequest !== request ||
            this.releaseStatus === 'released' ||
            this.stage?.imageSession ||
            owner !== (this.stage?.window?.global ?? application.global) ||
            owner.env === 'node'
          ) {
            return;
          }
          if (!res) {
            this.gifRequest = undefined;
            return;
          }
          this.renderGIF(decompressFrames(parseGIF(res), true));
        })
        .catch(e => {
          if (this.gifRequest === request) {
            this.gifRequest = undefined;
            console.error('Gif load error: ', e);
          }
        });
    } else {
      this.clearGif();
      if (source instanceof ArrayBuffer) {
        this.renderGIF(decompressFrames(parseGIF(source), true));
      }
    }
  }

  /** Allocate the frame buffers through the same environment that owns the image. */
  renderGIF(frames: ParsedFrame[]) {
    const owner = this.stage?.window?.global ?? application.global;
    this.loadedFrames = frames;
    this.frameIndex = 0;

    if (!this.tempCanvas) {
      this.tempCanvas = owner.createCanvas({});
      this.tempCtx = this.tempCanvas.getContext('2d');
    }

    if (!this.gifCanvas) {
      this.gifCanvas = owner.createCanvas({});
      this.gifCtx = this.gifCanvas.getContext('2d');
    }

    this.gifCanvas.width = frames[0].dims.width;
    this.gifCanvas.height = frames[0].dims.height;

    this.playing = true;
    this.lastTime = new Date().getTime();
    const animation = this.animate();
    this.gifAnimation = animation;
    if (this.attribute.timeline) {
      animation.setTimeline(this.attribute.timeline);
    }
    animation.to({}, 1000, 'linear').loop(Infinity);
  }

  renderFrame(context: CanvasRenderingContext2D, x: number, y: number) {
    // get the frame
    const frame = this.loadedFrames[this.frameIndex || 0];

    if (frame.disposalType === 2) {
      this.gifCtx.clearRect(0, 0, this.gifCanvas.width, this.gifCanvas.height);
    }

    // draw image into gifCanvas
    this.drawPatch(frame);

    // draw gifCanvas into stage
    this.manipulate(context, x, y);

    // update the frame index
    const diff = new Date().getTime() - this.lastTime;
    if (frame.delay < diff) {
      this.frameIndex++;
      this.lastTime = new Date().getTime();
    }
    if (this.frameIndex >= this.loadedFrames.length) {
      this.frameIndex = 0;
    }
  }

  drawPatch(frame: ParsedFrame) {
    const dims = frame.dims;

    if (
      !this.frameImageData ||
      dims.width !== this.frameImageData.width ||
      dims.height !== this.frameImageData.height
    ) {
      this.tempCanvas.width = dims.width;
      this.tempCanvas.height = dims.height;
      this.frameImageData = this.tempCtx.createImageData(dims.width, dims.height);
    }

    // set the patch data as an override
    this.frameImageData.data.set(frame.patch);

    // draw the patch back over the canvas
    this.tempCtx.putImageData(this.frameImageData, 0, 0);

    this.gifCtx.drawImage(this.tempCanvas, dims.left, dims.top);
  }

  manipulate(context: CanvasRenderingContext2D, x: number, y: number) {
    context.drawImage(
      this.gifCanvas,
      0,
      0,
      this.gifCanvas.width,
      this.gifCanvas.height,
      x,
      y,
      this.attribute.width,
      this.attribute.height
    );
  }

  setAttribute(key: string, value: any, forceUpdateTag?: boolean, context?: ISetAttributeContext): void {
    super.setAttribute(key, value, forceUpdateTag, context);
    if (key === 'gifImage') {
      this.loadGif();
    }
  }

  setAttributes(
    params: Partial<IGifImageGraphicAttribute>,
    forceUpdateTag?: boolean,
    context?: ISetAttributeContext
  ): void {
    super.setAttributes(params, forceUpdateTag, context);
    if ('gifImage' in params) {
      this.loadGif();
    }
  }
}

export function createGifImage(attributes: IGifImageGraphicAttribute): IGifImage {
  return new GifImage(attributes);
}
