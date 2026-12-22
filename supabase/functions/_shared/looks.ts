// Shared by tryon, turntable and prepare: how one look (model photo) and its 360° video are made and cached.
// deno-lint-ignore-file no-explicit-any
type SB = any;

export const HEELS: Record<string, string | null> = {
  none: null,
  black7: 'elegant black pointed heels',
  nude7: 'elegant nude beige pointed heels',
  black10: 'elegant black stiletto high heels',
  gold10: 'elegant gold stiletto high heels',
};
const BUILD: Record<string, string> = {
  xs: 'very slim',
  s: 'slim',
  m: 'average, medium',
  l: 'curvy, slightly full',
  xl: 'full-figured plus-size',
  xxl: 'plus-size, full-figured',
};
export const SKIN: Record<string, string> = {
  fair: 'very fair, light white skin',
  wheat: 'light wheat-toned skin',
  tan: 'tan olive skin',
  dark: 'deep dark brown skin',
};
const HEIGHT: Record<string, string> = { petite: 'petite, short', avg: 'average height', tall: 'tall' };

export type Look = { height: number; weight: number; heel: string; sheila: boolean; skin: string; view: string };

export function normalize(b: any): Look {
  return {
    height: Math.min(195, Math.max(135, Number(b.height) || 160)),
    weight: Math.min(140, Math.max(38, Number(b.weight) || 60)),
    heel: b.heel && b.heel in HEELS ? b.heel : 'none',
    sheila: b.sheila !== false,
    skin: b.skin && b.skin in SKIN ? b.skin : 'fair',
    view: ['side', 'side2', 'back'].includes(b.view) ? b.view : 'front',
  };
}

function bucket(height: number, weight: number) {
  const size = weight < 50 ? 'xs' : weight < 60 ? 's' : weight < 70 ? 'm' : weight < 82 ? 'l' : weight < 96 ? 'xl' : 'xxl';
  const tall = height < 155 ? 'petite' : height < 168 ? 'avg' : 'tall';
  return { size, tall };
}

async function hash(s: string) {
  const d = await crypto.subtle.digest('SHA-1', new TextEncoder().encode(s));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('').slice(0, 10);
}

export const DESIGN_FIELDS = 'id, photos, back_photo, published, length, cover_url, spin360, model_height, model_weight, model_heel';

/** Where this look's photo lives (whether or not it exists yet). */
export async function lookUrl(sb: SB, design: any, look: Look) {
  const front = (design.photos || [])[0];
  const { size, tall } = bucket(look.height, look.weight);
  const version = await hash(front + '|' + design.length + (look.view === 'back' ? '|' + (design.back_photo || '') : ''));
  const path = `${design.id}/${version}/${size}-${tall}-${look.heel}-${look.sheila ? 'sh' : 'nosh'}-${look.skin}${look.view === 'front' ? '' : '-' + look.view}-hd.jpg`;
  const pub = sb.storage.from('tryon').getPublicUrl(path).data.publicUrl as string;
  const isDefault =
    look.view === 'front' &&
    look.height === (design.model_height ?? 160) &&
    look.weight === (design.model_weight ?? 44) &&
    look.heel === (design.model_heel || 'black7');
  return { path, pub, isDefault };
}

async function setCover(sb: SB, design: any, pub: string, isDefault: boolean) {
  if (isDefault && design.cover_url !== pub) {
    await sb.from('designs').update({ cover_url: pub }).eq('id', design.id);
    design.cover_url = pub;
  }
}

/** The photo if it is already made, else null. */
export async function cachedLook(sb: SB, design: any, look: Look) {
  const { pub, isDefault } = await lookUrl(sb, design, look);
  const head = await fetch(pub, { method: 'HEAD' });
  if (!head.ok) return null;
  await setCover(sb, design, pub, isDefault);
  return pub;
}

/** Makes the photo with FASHN (1 credit, 2K) and stores it. */
export async function makeLook(sb: SB, design: any, look: Look, key: string, waitMs = 110_000) {
  const { path, pub, isDefault } = await lookUrl(sb, design, look);
  const front = (design.photos || [])[0];
  const photo = look.view === 'back' && design.back_photo ? design.back_photo : front;
  const { size, tall } = bucket(look.height, look.weight);
  const shoes = HEELS[look.heel];
  const length =
    design.length === 'floor' ? 'floor-length, touching the floor' : design.length === 'midi' ? 'mid-calf length' : 'ankle length';
  const prompt = [
    `Full-length fashion photo, head to toe, of a ${HEIGHT[tall]}, ${BUILD[size]} Gulf Arab woman with ${SKIN[look.skin]}, modelling modest fashion.`,
    `She wears exactly this abaya, ${length}, keeping every detail of the garment: collar, sleeves, buttons, pockets, seams, fabric texture and colour.`,
    look.sheila ? 'A matching black chiffon sheila hijab fully covers her hair and neck.' : 'Her hair is neatly styled.',
    shoes ? `She wears ${shoes}, visible below the hem.` : 'She wears simple flat shoes.',
    look.view === 'side'
      ? 'Three-quarter side view: her body is turned about 60 degrees to the side, showing the side profile of the abaya and how the sleeve and fabric fall.'
      : look.view === 'side2'
        ? 'Three-quarter side view from her other side: she is turned about 60 degrees to her left, facing toward the right edge of the frame, so the camera sees her right side, showing the side profile of the abaya and how the sleeve and fabric fall.'
      : look.view === 'back'
        ? 'Back view: she stands with her back to the camera, the camera sees her from behind, showing the full back of the abaya.' +
          (design.back_photo ? ' The product image shows the back of the abaya.' : '')
        : 'Front view, facing the camera.',
    'Standing gracefully, natural pose, luxury fashion studio, soft warm lighting, plain warm beige backdrop, photorealistic editorial photography.',
  ].join(' ');

  const run = await fetch('https://api.fashn.ai/v1/run', {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model_name: 'product-to-model',
      inputs: { product_image: photo, prompt, aspect_ratio: '2:3', resolution: '2k', generation_mode: 'balanced', output_format: 'jpeg', return_base64: true },
    }),
  });
  const started = await run.json().catch(() => ({}));
  if (!run.ok || !started.id) throw new Error('provider: ' + JSON.stringify(started?.error ?? run.status));

  const deadline = Date.now() + waitMs;
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 3000));
    const st = await fetch(`https://api.fashn.ai/v1/status/${started.id}`, { headers: { Authorization: `Bearer ${key}` } });
    const s = await st.json().catch(() => ({}));
    if (s.status === 'failed') throw new Error('provider: ' + (s.error?.message ?? 'failed'));
    if (s.status === 'completed' && s.output?.[0]) {
      const out: string = s.output[0];
      const b64 = out.includes(',') ? out.split(',')[1] : out;
      const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
      const up = await sb.storage.from('tryon').upload(path, bytes, { contentType: 'image/jpeg', upsert: true });
      if (up.error) throw new Error('storage: ' + up.error.message);
      await setCover(sb, design, pub, isDefault);
      return pub;
    }
  }
  throw new Error('timeout');
}

/**
 * The 360° video of a front photo. Returns {status: ready|processing|failed|not_ready, url?}.
 * Only starts a new (paid) video when `mayStart` is true.
 */
export async function video(sb: SB, design: any, photo: string, key: string, mayStart: boolean) {
  // Keyed per photo and version: the 1080p videos replace the earlier 720p ones (head turned oddly).
  const src = photo + '#v1080';
  const { data: row } = await sb.from('turntables').select('*').eq('src', src).maybeSingle();
  if (row?.url) return { status: 'ready', url: row.url };

  if (row) {
    if (row.job === 'starting' || !row.job) {
      if (Date.now() - Date.parse(row.created_at) > 120_000) await sb.from('turntables').delete().eq('src', src);
      return { status: 'processing' };
    }
    const st = await fetch(`https://api.fashn.ai/v1/status/${row.job}`, { headers: { Authorization: `Bearer ${key}` } });
    const s = await st.json().catch(() => ({}));
    if (s.status === 'failed') {
      await sb.from('turntables').delete().eq('src', src);
      return { status: 'failed' };
    }
    if (s.status === 'completed' && s.output?.[0]) {
      const vid = await fetch(s.output[0]);
      if (!vid.ok) return { status: 'processing' };
      const bytes = new Uint8Array(await vid.arrayBuffer());
      const path = `${design.id}/turntable-${Date.now()}.mp4`;
      const up = await sb.storage.from('tryon').upload(path, bytes, { contentType: 'video/mp4', upsert: true });
      if (up.error) return { status: 'processing' };
      const url = sb.storage.from('tryon').getPublicUrl(path).data.publicUrl;
      await sb.from('turntables').update({ url, job: null }).eq('src', src);
      return { status: 'ready', url };
    }
    return { status: 'processing' };
  }

  if (!mayStart) return { status: 'not_ready' };
  // Claim first so the same video is never started twice.
  const { error: claimErr } = await sb.from('turntables').insert({ src, design_id: design.id, job: 'starting' });
  if (claimErr) return { status: 'processing' };
  const run = await fetch('https://api.fashn.ai/v1/run', {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model_name: 'image-to-video',
      inputs: {
        image: photo,
        end_image: photo,
        prompt: 'She slowly turns in place a full circle, head and body turning together, then faces the camera again. Static camera.',
        duration: 5, // 6 credits at 1080p
        resolution: '1080p',
      },
    }),
  });
  const started = await run.json().catch(() => ({}));
  if (!run.ok || !started.id) {
    await sb.from('turntables').delete().eq('src', src);
    return { status: 'failed' };
  }
  await sb.from('turntables').update({ job: started.id }).eq('src', src);
  return { status: 'processing' };
}
