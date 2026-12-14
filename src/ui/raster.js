// src/ui/raster.js (v1.2.2, roadmap §3 and §7; classic 1.1's rasterizeSVG, rasterizeBitmap and canvasPNG in js/utils.js are the oracle): the
// icon rasterizer, the two steps of showing an untrusted image that need the page's own image decoder and a canvas. src/core/blobs.js
// injects `raster` into its cache and owns every rule about when and how often to rasterize (one at a time, a deadline, a kept result);
// this file only draws.
//
// What it holds:
//   - rasterizeSVG(blob): an SVG file is decoded only by an off-screen Image (createImageBitmap refuses SVG Blobs in Chromium) that is never
//     put in the document, loading an object URL of an image/svg+xml copy that this code revokes on load or error. A natural size of 0 is
//     drawn at RASTER_SIZE.
//   - rasterizeBitmap(blob): an image/* file whose bytes are not a safe image: createImageBitmap, closed in a `finally`, drawn directly (no
//     Image and no object URL).
//   - both give a PNG data URL of the picture scaled to RASTER_SIZE on its longer side (alpha kept, no background), or null when it can't be
//     drawn (a tainted canvas or any failure).
//   - `raster`, the frozen { svg, bitmap } that blobs.js takes.
//
// What it must never do: put an element in the document, give a file's own bytes to an <img> in the page, keep an object URL after the load
// or error that used it, log, or decide anything about which file to rasterize or when (blobs.js does). It is the only DOM file under src/.

import { RASTER_SIZE } from '../core/blobs.js';

/** A canvas holding the source scaled to RASTER_SIZE on its longer side (alpha kept, no background), as a PNG data URL; null on failure. */
function canvasPNG(source, w, h) {
  try {
    const scale = RASTER_SIZE / Math.max(w, h);
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(w * scale));
    canvas.height = Math.max(1, Math.round(h * scale));
    const ctx = canvas.getContext('2d');
    ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/png'); // a tainted canvas throws a SecurityError
  } catch (err) {
    return null;
  }
}

/** An off-screen Image (never in the document) loads an object URL of an image/svg+xml copy: this code owns that URL and revokes it on load or error. */
export function rasterizeSVG(blob) {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(new Blob([blob], { type: 'image/svg+xml' }));
    const img = new Image();
    img.onload = () => {
      try {
        const usable = img.naturalWidth > 0 && img.naturalHeight > 0;
        resolve(canvasPNG(img, usable ? img.naturalWidth : RASTER_SIZE, usable ? img.naturalHeight : RASTER_SIZE));
      } finally {
        URL.revokeObjectURL(url);
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      resolve(null);
    };
    img.src = url;
  });
}

/** An image/* file whose bytes aren't a safe image: drawn from the decoded bitmap directly, with no Image and no blob URL. */
export async function rasterizeBitmap(blob) {
  let bitmap = null;
  try {
    bitmap = await createImageBitmap(blob);
    if (!(bitmap.width > 0 && bitmap.height > 0)) return null;
    return canvasPNG(bitmap, bitmap.width, bitmap.height);
  } catch (err) {
    return null;
  } finally {
    if (bitmap) bitmap.close();
  }
}

export const raster = Object.freeze({ svg: rasterizeSVG, bitmap: rasterizeBitmap });
