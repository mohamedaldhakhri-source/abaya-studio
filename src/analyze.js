// Reads an abaya photo in the browser and works out what the 3D model needs:
// main colour, a lighter trim colour, a body fabric swatch, a sleeve fabric swatch,
// and whether the sleeves are a different (sheer / textured) fabric.

const MAX_UPLOAD = 1600;

export function loadFileImage(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = url;
  });
}

/** Downscale a photo for upload (phones produce 4-8 MB images). */
export function shrink(img, max = MAX_UPLOAD, quality = 0.86) {
  const k = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
  const c = document.createElement('canvas');
  c.width = Math.round(img.naturalWidth * k);
  c.height = Math.round(img.naturalHeight * k);
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
  return new Promise((resolve) => c.toBlob((b) => resolve(b), 'image/jpeg', quality));
}

function pixels(img, w) {
  const k = w / img.naturalWidth;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = Math.round(img.naturalHeight * k);
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(img, 0, 0, c.width, c.height);
  return { data: ctx.getImageData(0, 0, c.width, c.height).data, w: c.width, h: c.height };
}

const lum = (r, g, b) => 0.299 * r + 0.587 * g + 0.114 * b;

function regionStats(px, x0, y0, x1, y1) {
  const rs = [];
  const gs = [];
  const bs = [];
  const ls = [];
  for (let y = Math.floor(y0 * px.h); y < y1 * px.h; y++)
    for (let x = Math.floor(x0 * px.w); x < x1 * px.w; x++) {
      const i = (y * px.w + x) * 4;
      rs.push(px.data[i]);
      gs.push(px.data[i + 1]);
      bs.push(px.data[i + 2]);
      ls.push(lum(px.data[i], px.data[i + 1], px.data[i + 2]));
    }
  const med = (a) => a.sort((p, q) => p - q)[a.length >> 1] || 0;
  const mean = ls.reduce((s, v) => s + v, 0) / (ls.length || 1);
  const sd = Math.sqrt(ls.reduce((s, v) => s + (v - mean) ** 2, 0) / (ls.length || 1));
  return { r: med(rs), g: med(gs), b: med(bs), sd, n: ls.length };
}

const hex = ({ r, g, b }) => '#' + [r, g, b].map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0')).join('');

function lighten(c, t) {
  return { r: c.r + (255 - c.r) * t, g: c.g + (255 - c.g) * t, b: c.b + (255 - c.b) * t };
}

function cropToBlob(img, x, y, size) {
  const c = document.createElement('canvas');
  c.width = c.height = 512;
  c.getContext('2d').drawImage(img, x, y, size, size, 0, 0, 512, 512);
  return new Promise((resolve) => c.toBlob((b) => resolve(b), 'image/jpeg', 0.9));
}

export async function analyzeAbaya(img) {
  const px = pixels(img, 240);
  // The front of the abaya, below the chest and away from the opening.
  const body = regionStats(px, 0.36, 0.58, 0.46, 0.85);
  const body2 = regionStats(px, 0.54, 0.58, 0.64, 0.85);
  const main = lum(body.r, body.g, body.b) <= lum(body2.r, body2.g, body2.b) + 30 ? body : body2;
  const dist = (i) => Math.hypot(px.data[i] - main.r, px.data[i + 1] - main.g, px.data[i + 2] - main.b);

  // Find the sleeve: the left-most run of garment-coloured pixels around mid height.
  let sleeve = null;
  for (const yf of [0.5, 0.45, 0.55, 0.6]) {
    const y = Math.round(yf * px.h);
    let start = -1;
    for (let x = 0; x < px.w; x++) {
      const on = dist((y * px.w + x) * 4) < 70;
      if (on && start < 0) start = x;
      if ((!on || x === px.w - 1) && start >= 0) {
        if (x - start > px.w * 0.03) {
          const runW = x - start;
          const sw = Math.min(runW * 0.7, px.w * 0.1, runW > px.w * 0.25 ? px.w * 0.06 : 1e9);
          const cx = runW > px.w * 0.25 ? start + sw * 0.9 : start + runW / 2;
          sleeve = { x: (cx - sw / 2) / px.w, y: yf - sw / 2 / px.h, s: sw / px.w };
          break;
        }
        start = -1;
      }
    }
    if (sleeve) break;
  }

  const W = img.naturalWidth;
  const H = img.naturalHeight;
  const bodySize = Math.round(Math.min(0.08 * W, 0.08 * H));
  const bodyCrop = await cropToBlob(img, Math.round((main === body ? 0.36 : 0.54) * W), Math.round(0.84 * H), bodySize);

  let sleeveCrop = null;
  let sheer = false;
  if (sleeve) {
    const sx = Math.round(sleeve.x * W);
    const sy = Math.round(sleeve.y * H);
    const ss = Math.max(24, Math.round(sleeve.s * W));
    const st = regionStats(px, sleeve.x, sleeve.y, sleeve.x + sleeve.s, sleeve.y + (sleeve.s * px.w) / px.h);
    const diff = Math.hypot(st.r - main.r, st.g - main.g, st.b - main.b);
    // A sleeve that is lighter or busier than the body is a different (often sheer) fabric.
    if (st.sd > main.sd * 1.5 + 3 || diff > 18) {
      sleeveCrop = await cropToBlob(img, sx, sy, ss);
      sheer = lum(st.r, st.g, st.b) > lum(main.r, main.g, main.b) + 6 || st.sd > main.sd * 2 + 4;
    }
  }

  const l = lum(main.r, main.g, main.b);
  return {
    color: hex(main),
    accent: hex(l < 60 ? lighten(main, 0.18) : lighten(main, -0.25)),
    bodyCrop,
    sleeveCrop,
    sheer,
  };
}
