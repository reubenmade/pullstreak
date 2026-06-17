/**
 * Scans a downscaled copy of the image to find the row and column with the
 * most colour/light variation, mirroring the tutorial's advice to sample
 * "the area with the most colours and light levels".
 */
export function suggestLinePositions(image: HTMLImageElement): { row: number; column: number } {
  const maxSide = 200;
  const scale = Math.min(1, maxSide / Math.max(image.naturalWidth, image.naturalHeight));
  const w = Math.max(1, Math.round(image.naturalWidth * scale));
  const h = Math.max(1, Math.round(image.naturalHeight * scale));

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return { row: 0.5, column: 0.5 };
  ctx.drawImage(image, 0, 0, w, h);
  const { data } = ctx.getImageData(0, 0, w, h);

  const rowVariance = new Array(h).fill(0);
  const colVariance = new Array(w).fill(0);

  for (let y = 0; y < h; y++) {
    let sum = 0;
    let sumSq = 0;
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const lum = (data[i] + data[i + 1] + data[i + 2]) / 3;
      sum += lum;
      sumSq += lum * lum;
    }
    const mean = sum / w;
    rowVariance[y] = sumSq / w - mean * mean;
  }

  for (let x = 0; x < w; x++) {
    let sum = 0;
    let sumSq = 0;
    for (let y = 0; y < h; y++) {
      const i = (y * w + x) * 4;
      const lum = (data[i] + data[i + 1] + data[i + 2]) / 3;
      sum += lum;
      sumSq += lum * lum;
    }
    const mean = sum / h;
    colVariance[x] = sumSq / h - mean * mean;
  }

  const bestRow = rowVariance.indexOf(Math.max(...rowVariance));
  const bestCol = colVariance.indexOf(Math.max(...colVariance));

  return {
    row: h > 1 ? bestRow / (h - 1) : 0.5,
    column: w > 1 ? bestCol / (w - 1) : 0.5,
  };
}
