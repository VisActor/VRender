// This adapter is reachable from browser entries. Keep Node globals out of their ambient types.
interface ImageBuffer extends Uint8Array {
  readUInt16BE: (offset: number) => number;
  readUInt32BE: (offset: number) => number;
  toString: (encoding?: string, start?: number, end?: number) => string;
}
declare const Buffer: {
  isBuffer: (value: unknown) => value is ImageBuffer;
  from: (value: string | Uint8Array, encoding?: string) => ImageBuffer;
  byteLength: (value: string) => number;
};

/** Verify the native decoder will receive a Node Buffer, never a URL or path. */
export function isImageBuffer(value: unknown): value is ImageBuffer {
  return Buffer.isBuffer(value);
}

export const MAX_BYTES = 5 * 1024 * 1024;

/** Bound decoded surfaces independently of the compressed download size. */
function checkSurface(width: number, height: number) {
  if (!(width >= 1 && height >= 1 && width * height <= 16 * 1024 * 1024 && Math.max(width, height) <= 16384)) {
    throw new Error('Unsupported image dimensions');
  }
}

/** Read dimensions from a baseline or progressive JPEG before handing it to native code. */
function jpegSize(bytes: ImageBuffer) {
  let cursor = 2;
  while (cursor < bytes.length && bytes[cursor] === 255) {
    while (bytes[cursor] === 255) {
      cursor++;
    }
    const code = bytes[cursor++];
    const segment = bytes.readUInt16BE(cursor);
    if (segment < 2 || cursor + segment > bytes.length) {
      break;
    }
    if (code === 0xc0 || code === 0xc1 || code === 0xc2) {
      if (segment < 8) {
        break;
      }
      checkSurface(bytes.readUInt16BE(cursor + 5), bytes.readUInt16BE(cursor + 3));
      return;
    }
    // Only metadata, comment and table segments can precede the frame.
    if (!(code >= 0xe0 && code <= 0xef) && ![0xfe, 0xdb, 0xc4, 0xdd].includes(code)) {
      break;
    }
    cursor += segment;
  }
  throw new Error('Missing JPEG frame');
}

/** Require the declared media type to match the actual bytes, including for data URLs. */
export function verifyRaster<T extends Uint8Array>(bytes: T, mime: string): T {
  if (!Buffer.isBuffer(bytes) || bytes.length > MAX_BYTES || !bytes.length) {
    throw new Error('Invalid image buffer');
  }
  if (
    mime === 'image/png' &&
    bytes.length >= 33 &&
    bytes.toString('hex', 0, 16) === '89504e470d0a1a0a0000000d49484452'
  ) {
    checkSurface(bytes.readUInt32BE(16), bytes.readUInt32BE(20));
  } else if (mime === 'image/jpeg' && bytes[0] === 255 && bytes[1] === 216) {
    jpegSize(bytes);
  } else {
    throw new Error('Unexpected image signature');
  }
  return bytes;
}

/** Decode a canonical, bounded Base64 payload without invoking a URL-aware decoder. */
export function dataImage(source: string): Uint8Array {
  const comma = source.indexOf(',');
  if (comma < 0 || comma > 22 || source.length - comma - 1 > Math.ceil(MAX_BYTES / 3) * 4) {
    throw new Error('Invalid data URL size');
  }
  const header = source.slice(0, comma);
  if (header !== 'data:image/png;base64' && header !== 'data:image/jpeg;base64') {
    throw new Error('Unsupported data URL');
  }
  const payload = source.slice(comma + 1);
  const bytes = Buffer.from(payload, 'base64');
  if (bytes.toString('base64') !== payload) {
    throw new Error('Invalid Base64');
  }
  return verifyRaster(bytes, header.slice(5, -7));
}

/** Allow only standalone vector shapes. Reject indirection before constructing Resvg. */
export function rasterize(source: string, Resvg: any): Uint8Array {
  if (
    typeof source !== 'string' ||
    source.length > MAX_BYTES ||
    Buffer.byteLength(source) > MAX_BYTES ||
    !source.startsWith('<svg') ||
    /[&\\]|<[^/a-z]|href|style|url\s*\(|@import|xml:base/i.test(source) ||
    /<\/?(?!(?:svg|g|path|rect|circle|ellipse|line|polyline|polygon|text|tspan|title|desc|defs|linearGradient|radialGradient|stop)(?:[\s/>]))[a-z:]/i.test(
      source
    )
  ) {
    throw new Error('Only standalone SVG shapes are supported');
  }
  const drawing = new Resvg(source, { font: { loadSystemFonts: false } });
  checkSurface(drawing.width, drawing.height);
  return verifyRaster(Buffer.from(drawing.render().asPng()), 'image/png');
}
