/**
 * Part A #6 (Md, 3 Dec 2026): a REAL clarity check of a photo/scan, done in
 * the browser's memory — the pixels are analysed on a canvas and only these
 * numbers go to the server (which turns them into the verdict). Nothing is
 * stored anywhere.
 *
 * - brightness: mean luma (0–255) → too dark / washed out
 * - contrast:   luma standard deviation
 * - sharpness:  variance of the Laplacian on a ≤512 px greyscale copy → blur
 * - edgeAtBorder: share of strong edges in the outer 3% band → the document
 *   runs off the frame (cropped)
 */
export type PixelMetrics = {
  width: number;
  height: number;
  meanLuma: number;
  lumaStd: number;
  sharpness: number;
  darkRatio: number;
  brightRatio: number;
  edgeAtBorder: number;
};

async function loadBitmap(file: Blob): Promise<ImageBitmap | HTMLImageElement> {
  if (typeof createImageBitmap === "function") return createImageBitmap(file);
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    return img;
  } finally {
    URL.revokeObjectURL(url);
  }
}

export async function measureImageClarity(file: Blob): Promise<PixelMetrics | null> {
  if (!/^image\/(png|jpe?g|webp)$/i.test(file.type)) return null;
  try {
    const bmp = await loadBitmap(file);
    const width = "naturalWidth" in bmp ? bmp.naturalWidth : bmp.width;
    const height = "naturalHeight" in bmp ? bmp.naturalHeight : bmp.height;
    if (!width || !height) return null;
    const scale = Math.min(1, 512 / Math.max(width, height));
    const w = Math.max(8, Math.round(width * scale));
    const h = Math.max(8, Math.round(height * scale));
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) return null;
    ctx.drawImage(bmp as CanvasImageSource, 0, 0, w, h);
    if ("close" in bmp && typeof bmp.close === "function") bmp.close();
    const { data } = ctx.getImageData(0, 0, w, h);
    const luma = new Float32Array(w * h);
    let sum = 0;
    let dark = 0;
    let bright = 0;
    for (let i = 0, p = 0; p < luma.length; i += 4, p++) {
      const y = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
      luma[p] = y;
      sum += y;
      if (y < 40) dark++;
      if (y > 235) bright++;
    }
    const n = luma.length;
    const mean = sum / n;
    let varSum = 0;
    for (let p = 0; p < n; p++) varSum += (luma[p] - mean) ** 2;
    // Laplacian variance (4-neighbour) and strong-edge census.
    let lapSum = 0;
    let lapSq = 0;
    let lapN = 0;
    let edgesTotal = 0;
    let edgesBorder = 0;
    const bx = Math.max(1, Math.round(w * 0.03));
    const by = Math.max(1, Math.round(h * 0.03));
    for (let y = 1; y < h - 1; y++) {
      for (let x = 1; x < w - 1; x++) {
        const c = y * w + x;
        const lap = luma[c - 1] + luma[c + 1] + luma[c - w] + luma[c + w] - 4 * luma[c];
        lapSum += lap;
        lapSq += lap * lap;
        lapN++;
        if (Math.abs(lap) > 40) {
          edgesTotal++;
          if (x < bx || x >= w - bx || y < by || y >= h - by) edgesBorder++;
        }
      }
    }
    const lapMean = lapSum / Math.max(1, lapN);
    return {
      width,
      height,
      meanLuma: Math.round(mean * 10) / 10,
      lumaStd: Math.round(Math.sqrt(varSum / n) * 10) / 10,
      sharpness: Math.round((lapSq / Math.max(1, lapN) - lapMean * lapMean) * 10) / 10,
      darkRatio: Math.round((dark / n) * 1000) / 1000,
      brightRatio: Math.round((bright / n) * 1000) / 1000,
      edgeAtBorder: edgesTotal ? Math.round((edgesBorder / edgesTotal) * 1000) / 1000 : 0,
    };
  } catch {
    return null;
  }
}
