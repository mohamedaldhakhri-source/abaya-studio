import * as THREE from 'three';

const cache = new Map();

function hexToRgb(hex) {
  const h = hex.replace('#', '');
  const n = parseInt(h.length === 3 ? h.split('').map((c) => c + c).join('') : h, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function weave(ctx, size, color) {
  const [r, g, b] = hexToRgb(color);
  const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  const tone = lum > 0.5 ? '0,0,0' : '255,255,255';
  ctx.globalAlpha = 1;
  for (let y = 0; y < size; y += 2) {
    ctx.fillStyle = `rgba(${tone},${0.025 + Math.random() * 0.02})`;
    ctx.fillRect(0, y, size, 1);
  }
  for (let x = 0; x < size; x += 3) {
    ctx.fillStyle = `rgba(${tone},${0.015 + Math.random() * 0.015})`;
    ctx.fillRect(x, 0, 1, size);
  }
}

function diamondBand(ctx, x, y, w, h, accent, vertical) {
  ctx.save();
  ctx.fillStyle = accent;
  ctx.strokeStyle = accent;
  ctx.globalAlpha = 0.95;
  if (vertical) {
    ctx.fillRect(x - w / 2 - 3, y, 2, h);
    ctx.fillRect(x + w / 2 + 1, y, 2, h);
    const step = w * 1.1;
    for (let yy = y + step / 2; yy < y + h; yy += step) {
      ctx.beginPath();
      ctx.moveTo(x, yy - w / 2);
      ctx.lineTo(x + w / 2 - 2, yy);
      ctx.lineTo(x, yy + w / 2);
      ctx.lineTo(x - w / 2 + 2, yy);
      ctx.closePath();
      ctx.globalAlpha = 0.9;
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(x, yy, w / 7, 0, Math.PI * 2);
      ctx.fill();
    }
  } else {
    ctx.fillRect(x, y, w, 3);
    ctx.fillRect(x, y + h - 3, w, 3);
    const step = h * 1.1;
    for (let xx = x + step / 2; xx < x + w; xx += step) {
      ctx.beginPath();
      ctx.moveTo(xx - h / 2 + 4, y + h / 2);
      ctx.lineTo(xx, y + 6);
      ctx.lineTo(xx + h / 2 - 4, y + h / 2);
      ctx.lineTo(xx, y + h - 6);
      ctx.closePath();
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(xx, y + h / 2, h / 9, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.restore();
}

function drawPattern(ctx, size, d, part) {
  const accent = d.accent || '#c9a45c';
  ctx.save();
  switch (d.pattern) {
    case 'stripes': {
      ctx.strokeStyle = accent;
      for (let x = -size; x < size * 2; x += 46) {
        ctx.globalAlpha = 0.28;
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.moveTo(x, size);
        ctx.lineTo(x + size * 0.35, 0);
        ctx.stroke();
      }
      break;
    }
    case 'geometric': {
      ctx.strokeStyle = accent;
      ctx.lineWidth = 2;
      ctx.globalAlpha = 0.45;
      const s = 64;
      for (let y = 0; y <= size; y += s) {
        for (let x = 0; x <= size; x += s) {
          ctx.beginPath();
          ctx.moveTo(x, y - s / 2);
          ctx.lineTo(x + s / 2, y);
          ctx.lineTo(x, y + s / 2);
          ctx.lineTo(x - s / 2, y);
          ctx.closePath();
          ctx.stroke();
          ctx.beginPath();
          ctx.arc(x + s / 2, y + s / 2, 3, 0, Math.PI * 2);
          ctx.fillStyle = accent;
          ctx.fill();
        }
      }
      break;
    }
    case 'dots': {
      ctx.fillStyle = accent;
      let seed = 7;
      const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
      for (let i = 0; i < 1400; i++) {
        const y = Math.pow(rnd(), 0.6) * size;
        const x = rnd() * size;
        ctx.globalAlpha = 0.4 + 0.5 * rnd();
        ctx.beginPath();
        ctx.arc(x, y, 2 + rnd() * 3.5, 0, Math.PI * 2);
        ctx.fill();
      }
      break;
    }
    default:
      break;
  }
  ctx.restore();
  // Embroidered trims: front opening + hem for the body, cuffs for the sleeves.
  if (d.pattern === 'border' || d.pattern === 'geometric' || d.pattern === 'dots') {
    const band = d.pattern === 'border' ? 46 : 28;
    if (part === 'body') {
      diamondBand(ctx, size / 2, 0, band * 0.8, size, accent, true);
      diamondBand(ctx, 0, size - band - 6, size, band, accent, false);
    } else {
      diamondBand(ctx, 0, size - band - 6, size, band, accent, false);
    }
  }
}

function makeCanvas(size) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  return c;
}

function toTexture(canvas, renderer) {
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = renderer ? Math.min(8, renderer.capabilities.getMaxAnisotropy()) : 1;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  return tex;
}

const imageCache = new Map();
function loadImage(url) {
  if (!imageCache.has(url)) {
    imageCache.set(
      url,
      new Promise((resolve, reject) => {
        const img = new Image();
        img.crossOrigin = 'anonymous';
        img.onload = () => resolve(img);
        img.onerror = reject;
        img.src = url;
      }),
    );
  }
  return imageCache.get(url);
}

/** Returns a texture immediately; if the design has an uploaded fabric image it is painted in when loaded. */
export function fabricTexture(d, part, renderer) {
  const src = part === 'sleeve' ? d.sleeve_url || d.image_url : d.image_url;
  const key = [d.color, d.accent, d.pattern, src || '', part].join('|');
  if (cache.has(key)) return cache.get(key);
  const size = 1024;
  const canvas = makeCanvas(size);
  const ctx = canvas.getContext('2d');
  const paint = (img) => {
    ctx.globalAlpha = 1;
    ctx.fillStyle = d.color || '#111';
    ctx.fillRect(0, 0, size, size);
    if (img) {
      // Mirror alternate tiles so the photo swatch repeats without visible seams.
      const tile = size / 4;
      const h = tile * (img.height / img.width);
      let row = 0;
      for (let y = 0; y < size; y += h, row++) {
        let col = 0;
        for (let x = 0; x < size; x += tile, col++) {
          ctx.save();
          ctx.translate(x + (col % 2 ? tile : 0), y + (row % 2 ? h : 0));
          ctx.scale(col % 2 ? -1 : 1, row % 2 ? -1 : 1);
          ctx.drawImage(img, 0, 0, tile, h);
          ctx.restore();
        }
      }
    }
    if (!img) weave(ctx, size, d.color || '#111');
    drawPattern(ctx, size, d, part);
  };
  paint(null);
  const tex = toTexture(canvas, renderer);
  if (src) {
    loadImage(src)
      .then((img) => {
        paint(img);
        tex.needsUpdate = true;
      })
      .catch(() => {});
  }
  cache.set(key, tex);
  return tex;
}
