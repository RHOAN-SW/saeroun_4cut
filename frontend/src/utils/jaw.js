let modelPromise;

export function prepareJaw() {
  modelPromise ??= import('@mediapipe/tasks-vision').then(async ({ FaceLandmarker, FilesetResolver }) => {
    const files = await FilesetResolver.forVisionTasks('/vision');
    return FaceLandmarker.createFromOptions(files, {
      baseOptions: { modelAssetPath: '/vision/face.task' },
      runningMode: 'IMAGE',
      numFaces: 6,
    });
  }).catch(error => {
    modelPromise = null;
    throw error;
  });
  return modelPromise;
}

const jawSides = [
  [234, 93, 132, 58, 172, 136, 150, 149, 176, 148, 152],
  [454, 323, 361, 288, 397, 365, 379, 378, 400, 377, 152],
];

function smooth(t) {
  t = Math.min(1, Math.max(0, t));
  return t * t * (3 - 2 * t);
}

// Find the outermost intersection of a scanline with the jaw, in face coordinates.
function edgeAt(points, y) {
  let edge = 0;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1], b = points[i];
    if ((a.y > y) === (b.y > y)) continue;
    edge = Math.max(edge, a.x + (b.x - a.x) * (y - a.y) / (b.y - a.y));
  }
  return edge;
}

function sample(data, src, w, h, x, y, sx, sy) {
  if (sx < 0 || sy < 0 || sx >= w - 1 || sy >= h - 1) return;
  const u = Math.floor(sx), v = Math.floor(sy);
  const fx = sx - u, fy = sy - v;
  for (let c = 0; c < 3; c++) {
    const i = (v * w + u) * 4 + c;
    const j = i + w * 4;
    data[(y * w + x) * 4 + c] =
      (src[i] * (1 - fx) + src[i + 4] * fx) * (1 - fy) +
      (src[j] * (1 - fx) + src[j + 4] * fx) * fy;
  }
}

// Feather each small patch independently in the coordinate system of the face.
function retouchPatch(ctx, cx, cy, ux, uy, rx, ry, amount, eye) {
  const pad = Math.ceil(Math.max(rx, ry)) + 2;
  const left = Math.max(0, Math.floor(cx) - pad);
  const top = Math.max(0, Math.floor(cy) - pad);
  const w = Math.min(ctx.canvas.width - left, 2 * pad + 1);
  const h = Math.min(ctx.canvas.height - top, 2 * pad + 1);
  if (w < 4 || h < 4 || rx < 3 || ry < 3) return;
  const patch = ctx.getImageData(left, top, w, h);
  const data = patch.data;
  const src = data.slice();
  const step = Math.max(1, Math.round(rx / 22));
  const offsets = [-w-1, -w, -w+1, -1, 1, w-1, w, w+1].map(n => n * step * 4);
  for (let y = step; y < h - step; y++) {
    for (let x = step; x < w - step; x++) {
      const dx = x + left - cx, dy = y + top - cy;
      const r2 = ((dx * ux + dy * uy) / rx) ** 2 + ((dy * ux - dx * uy) / ry) ** 2;
      if (r2 >= 1) continue;
      const mix = amount * smooth((1 - r2) / .8);
      if (eye) {
        sample(data, src, w, h, x, y, x - mix * dx, y - mix * dy);
        continue;
      }
      // Range-weighted smoothing preserves edges and most of the original texture.
      const i = (y * w + x) * 4;
      let red = 0, green = 0, blue = 0, total = 1;
      for (const offset of offsets) {
        const j = i + offset;
        const dr = src[j] - src[i], dg = src[j+1] - src[i+1], db = src[j+2] - src[i+2];
        const weight = Math.max(0, 1 - (dr*dr + dg*dg + db*db) / 3600);
        total += weight;
        red += weight * dr;
        green += weight * dg;
        blue += weight * db;
      }
      data[i] += mix * red / total;
      data[i+1] += mix * green / total;
      data[i+2] += mix * blue / total;
    }
  }
  ctx.putImageData(patch, left, top);
}

export function retouchFaces(ctx, faces, level) {
  const strength = [0, .008, .014, .021][level];
  if (!strength) return false;
  const { width, height } = ctx.canvas;
  let changed = false;
  for (const face of faces) {
    const px = i => face[i].x * width;
    const py = i => face[i].y * height;
    const dx = px(454) - px(234), dy = py(454) - py(234);
    const span = Math.hypot(dx, dy);
    if (span < 48) continue;
    const ux = dx / span, uy = dy / span;
    const cx = (px(234) + px(454)) / 2, cy = (py(234) + py(454)) / 2;
    const across = (x, y) => (x - cx) * ux + (y - cy) * uy;
    const down = (x, y) => (y - cy) * ux - (x - cx) * uy;
    const chin = down(px(152), py(152));
    // Fade out for profile views where the far cheek is occluded.
    const frontal = smooth((.29 - Math.abs(across(px(1), py(1))) / span) / .16);
    if (!frontal || chin < .28 * span) continue;

    const skin = frontal * [0, .18, .30, .42][level];
    for (const i of [205, 425]) {
      retouchPatch(ctx, px(i), py(i), ux, uy, span * .145, span * .13, skin, false);
    }
    retouchPatch(ctx, (px(10) + px(9)) / 2, (py(10) + py(9)) / 2,
      ux, uy, span * .23, span * .09, skin, false);

    for (const [a, b, upper, lower] of [[33, 133, 159, 145], [362, 263, 386, 374]]) {
      const ex = px(b) - px(a), ey = py(b) - py(a);
      const size = Math.hypot(ex, ey);
      if (size < 10 || size > span * .32) continue;
      const opening = Math.abs((py(lower)-py(upper))*ex - (px(lower)-px(upper))*ey) / (size*size);
      const amount = frontal * smooth((opening - .08) / .12) * [0, .018, .032, .047][level];
      if (!amount) continue;
      retouchPatch(ctx, (px(a)+px(b))/2, (py(upper)+py(lower))/2,
        ex/size, ey/size, size * .82, size * .46, amount, true);
    }

    for (const [index, ids] of jawSides.entries()) {
      const side = index ? 1 : -1;
      const points = ids.map(i => ({
        x: side * across(px(i), py(i)), y: down(px(i), py(i)),
      }));
      const pad = Math.ceil(.25 * span + 4);
      const left = Math.max(0, Math.floor(Math.min(...ids.map(px))) - pad);
      const top = Math.max(0, Math.floor(Math.min(...ids.map(py))) - pad);
      const w = Math.min(width, Math.ceil(Math.max(...ids.map(px))) + pad) - left;
      const h = Math.min(height, Math.ceil(Math.max(...ids.map(py))) + pad) - top;
      if (w < 2 || h < 2) continue;
      const patch = ctx.getImageData(left, top, w, h);
      const src = patch.data.slice();
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const row = down(x + left, y + top);
          const t = row / chin;
          if (t <= .08 || t >= .96) continue;
          const lateral = side * across(x + left, y + top);
          if (lateral <= .14 * span) continue;
          const depth = edgeAt(points, row) - lateral;
          if (depth <= 0 || depth >= .23 * span) continue;
          // Keep the chin, mouth and background fixed. Extend the adjacent
          // edge colour into the narrow strip uncovered by the new outline.
          const weight = smooth((t - .08) / .48) * smooth((.96 - t) / .36)
            * smooth((lateral / span - .14) / .12) * smooth(1 - depth / (.23 * span));
          const shift = side * Math.min(span * strength * frontal * weight, depth + 1.5);
          const sx = x + ux * shift;
          const sy = y + uy * shift;
          sample(patch.data, src, w, h, x, y, sx, sy);
          changed = true;
        }
      }
      ctx.putImageData(patch, left, top);
    }
  }
  return changed;
}
