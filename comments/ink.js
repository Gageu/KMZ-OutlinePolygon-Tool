// All thresholds are relative to a scan rendered at 1530 pixels wide.
export function dark(data, i) {
  return data[4 * i] + 2 * data[4 * i + 1] + data[4 * i + 2] < 700;
}

// Maximize the horizontal projection of printed text. Skip page edges,
// staples, the heading and handwritten margin. Only the OCR copy is rotated.
export function skew({ data, width: w, height: h }) {
  const xs = [],
    ys = [];
  for (let y = Math.floor(0.12 * h); y < 0.94 * h; y++) {
    for (let x = Math.floor(0.09 * w); x < 0.71 * w; x += 3) {
      if (dark(data, y * w + x)) {
        xs.push(x);
        ys.push(y);
      }
    }
  }
  if (xs.length < 300) return 0;
  let best = 0,
    angle = 0,
    base;
  const rows = new Uint32Array(h);
  for (let step = -35; step <= 35; step++) {
    const slope = Math.tan((step * Math.PI) / 1800);
    rows.fill(0);
    for (let i = 0; i < xs.length; i++) rows[Math.round(ys[i] - xs[i] * slope)]++;
    const score = rows.reduce((sum, n) => sum + n * n, 0);
    if (!step) base = score;
    if (score > best) {
      best = score;
      angle = (step * Math.PI) / 1800;
    }
  }
  return best > base * 1.03 ? angle : 0;
}

// Find connected, thin, near-vertical strokes. Measuring the whole component
// tolerates pen wobble. The margin to its right must contain separate ink.
export function strokes({ data, width: w, height: h }) {
  const start = Math.floor(w * 0.66),
    mask = new Uint8Array(w * h);
  for (let y = Math.floor(h * 0.035); y < h * 0.97; y++) {
    for (let x = start; x < w - 1; x++) mask[y * w + x] = +dark(data, y * w + x);
  }
  const found = [],
    stack = [],
    offsets = [-w - 1, -w, -w + 1, -1, 1, w - 1, w, w + 1];
  for (let pos = 0; pos < mask.length; pos++) {
    if (!mask[pos]) continue;
    let x = pos % w,
      right = x,
      top = Math.floor(pos / w),
      bottom = top,
      count = 0;
    stack.push(pos);
    mask[pos] = 0;
    while (stack.length) {
      const p = stack.pop(),
        col = p % w;
      count++;
      x = Math.min(x, col);
      right = Math.max(right, col);
      bottom = Math.max(bottom, Math.floor(p / w));
      for (const d of offsets) {
        if (mask[p + d]) {
          mask[p + d] = 0;
          stack.push(p + d);
        }
      }
    }
    const height = bottom - top + 1;
    if (
      height < w * 0.019 ||
      height > h * 0.92 ||
      right - x > height * 0.28 ||
      count / height > w * 0.009 ||
      right > w * 0.94
    )
      continue;
    const mid = (top + bottom) / 2;
    const pad = Math.max(w * 0.021, Math.min(height / 2, w * 0.047));
    const left = right + Math.ceil(w * 0.003);
    let ink = 0;
    for (let y = Math.floor(mid - pad); y < mid + pad; y++) {
      for (let col = left; col < Math.min(w, right + w * 0.16); col++) ink += +dark(data, y * w + col);
    }
    if (ink < w * 0.04) continue;
    // A handwritten "1" can itself look like another margin stroke.
    if (found.some((s) => s.right < x && x - s.right < w * 0.045 && mid >= s.top - 6 && mid <= s.bottom + 6))
      continue;
    found.push({ x, right, top, bottom });
  }
  return found;
}

// Normalize the ink bounding box, retaining aspect ratio, and pool into 12x12.
export function descriptor(pixels, w, h) {
  let left = w,
    right = 0,
    top = h,
    bottom = 0;
  for (let i = 0; i < pixels.length; i++)
    if (pixels[i] > 0.2) {
      left = Math.min(left, i % w);
      right = Math.max(right, i % w);
      top = Math.min(top, Math.floor(i / w));
      bottom = Math.max(bottom, Math.floor(i / w));
    }
  const bins = new Float32Array(144);
  const scale = 11 / Math.max(right - left + 1, bottom - top + 1);
  for (let y = top; y <= bottom; y++)
    for (let x = left; x <= right; x++) {
      const col = Math.floor(6 + (x - (left + right) / 2) * scale);
      const row = Math.floor(6 + (y - (top + bottom) / 2) * scale);
      bins[row * 12 + col] += pixels[y * w + x];
    }
  const max = Math.max(...bins) || 1;
  return Uint8Array.from(bins, (v) => 255 * Math.sqrt(v / max));
}

export function digit(feature, samples) {
  const nearest = [];
  for (let offset = 0; offset < samples.length; offset += 144) {
    let distance = 0;
    for (let j = 0; j < 144; j++) distance += (samples[offset + j] - feature[j]) ** 2;
    if (nearest.length < 7 || distance < nearest.at(-1).distance) {
      nearest.push({ distance, label: (offset / 144) % 10 });
      nearest.sort((a, b) => a.distance - b.distance);
      if (nearest.length > 7) nearest.pop();
    }
  }
  const votes = Array(10).fill(0);
  nearest.forEach(({ label }) => votes[label]++);
  const n = votes.indexOf(Math.max(...votes));
  return votes[n] >= 4 ? String(n) : '';
}

// Read separated leading handwritten digits as a fallback to whole-label OCR.
export function handwritten({ data, width: w, height: h }, samples) {
  const segments = [];
  let start;
  for (let x = 0; x <= w; x++) {
    let ink = 0;
    if (x < w) for (let y = 0; y < h; y++) ink += +dark(data, y * w + x);
    if (ink && start === undefined) start = x;
    if (!ink && start !== undefined) {
      if (x - start >= 3) segments.push([start, x]);
      start = undefined;
    }
  }
  let number = '',
    end = 0;
  for (const [i, [a, b]] of segments.entries()) {
    if (i >= 6 || (i && a - segments[i - 1][1] > w * 0.057)) break;
    end = b;
    const pixels = new Uint8Array((b - a) * h);
    for (let y = 0; y < h; y++)
      for (let x = a; x < b; x++) pixels[y * (b - a) + x - a] = +dark(data, y * w + x);
    const n = digit(descriptor(pixels, b - a, h), samples);
    if (number.length === i) number += n;
  }
  return { number, end };
}
