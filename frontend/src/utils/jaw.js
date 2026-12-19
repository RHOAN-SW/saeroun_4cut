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

// Inverse-map pixels around each jaw corner along the tilted cheek axis.
export function slimJaw(ctx, faces, level) {
  const strength = [0, .025, .045, .065][level];
  if (!strength) return;
  const { width, height } = ctx.canvas;
  for (const face of faces) {
    const dx = (face[454].x - face[234].x) * width;
    const dy = (face[454].y - face[234].y) * height;
    const span = Math.hypot(dx, dy);
    if (span < 40) continue;
    const radius = span * .31;
    for (const [index, side] of [[172, -1], [397, 1]]) {
      const cx = face[index].x * width;
      const cy = face[index].y * height;
      const pad = Math.ceil(radius + span * strength + 2);
      const left = Math.max(0, Math.floor(cx - pad));
      const top = Math.max(0, Math.floor(cy - pad));
      const w = Math.min(width, Math.ceil(cx + pad)) - left;
      const h = Math.min(height, Math.ceil(cy + pad)) - top;
      if (w < 2 || h < 2) continue;
      const patch = ctx.getImageData(left, top, w, h);
      const src = patch.data.slice();
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const falloff = 1 - ((x + left - cx) ** 2 + (y + top - cy) ** 2) / radius ** 2;
          if (falloff <= 0) continue;
          const shift = side * strength * falloff ** 2;
          const sx = x + dx * shift;
          const sy = y + dy * shift;
          if (sx < 0 || sy < 0 || sx >= w - 1 || sy >= h - 1) continue;
          const u = Math.floor(sx), v = Math.floor(sy);
          const fx = sx - u, fy = sy - v;
          for (let c = 0; c < 3; c++) {
            const i = (v * w + u) * 4 + c;
            const j = i + w * 4;
            patch.data[(y * w + x) * 4 + c] =
              (src[i] * (1 - fx) + src[i + 4] * fx) * (1 - fy) +
              (src[j] * (1 - fx) + src[j + 4] * fx) * fy;
          }
        }
      }
      ctx.putImageData(patch, left, top);
    }
  }
}
