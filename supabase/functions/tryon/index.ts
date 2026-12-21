// AI try-on: shows the designer's abaya photo worn by a model of the customer's build.
// Uses FASHN product-to-model. Results are cached per design + body bucket in the `tryon` bucket,
// so each combination is generated (and billed) only once.
// Only the server's own preparation (`prepare`, service key) or the logged-in admin may generate;
// customers only ever get images that are already made, so browsing never costs anything.
import { createClient } from 'npm:@supabase/supabase-js@2';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

const HEELS: Record<string, string | null> = {
  none: null,
  black7: 'elegant black pointed heels',
  nude7: 'elegant nude beige pointed heels',
  black10: 'elegant black stiletto high heels',
  gold10: 'elegant gold stiletto high heels',
};

function bucket(height: number, weight: number) {
  const size = weight < 50 ? 'xs' : weight < 60 ? 's' : weight < 70 ? 'm' : weight < 82 ? 'l' : weight < 96 ? 'xl' : 'xxl';
  const tall = height < 155 ? 'petite' : height < 168 ? 'avg' : 'tall';
  return { size, tall };
}

const BUILD: Record<string, string> = {
  xs: 'very slim',
  s: 'slim',
  m: 'average, medium',
  l: 'curvy, slightly full',
  xl: 'full-figured plus-size',
  xxl: 'plus-size, full-figured',
};
const SKIN: Record<string, string> = {
  fair: 'very fair, light white skin',
  wheat: 'light wheat-toned skin',
  tan: 'tan olive skin',
  dark: 'deep dark brown skin',
};
const HEIGHT: Record<string, string> = { petite: 'petite, short', avg: 'average height', tall: 'tall' };

async function hash(s: string) {
  const d = await crypto.subtle.digest('SHA-1', new TextEncoder().encode(s));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('').slice(0, 10);
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return json({ error: 'method' }, 405);

  const key = Deno.env.get('FASHN_API_KEY');
  if (!key) return json({ error: 'not_configured' }, 503);

  let body: { design_id?: string; height?: number; weight?: number; heel?: string; sheila?: boolean; view?: string; skin?: string };
  try {
    body = await req.json();
  } catch {
    return json({ error: 'bad_request' }, 400);
  }
  const height = Math.min(195, Math.max(135, Number(body.height) || 160));
  const weight = Math.min(140, Math.max(38, Number(body.weight) || 60));
  const heel = body.heel && body.heel in HEELS ? body.heel : 'none';
  const sheila = body.sheila !== false;
  const skin = body.skin && body.skin in SKIN ? body.skin : 'fair';
  const view = body.view === 'side' || body.view === 'back' ? body.view : 'front';

  const sb = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
  const { data: design } = await sb
    .from('designs')
    .select('id, photos, back_photo, published, length, cover_url')
    .eq('id', String(body.design_id || ''))
    .maybeSingle();
  if (!design || !design.published) return json({ error: 'not_found' }, 404);
  const front = (design.photos || [])[0];
  if (!front) return json({ error: 'no_photo' }, 422);
  // For the back view, use the designer's back photo when there is one.
  const photo = view === 'back' && design.back_photo ? design.back_photo : front;

  const { size, tall } = bucket(height, weight);
  const version = await hash(front + '|' + design.length + (view === 'back' ? '|' + (design.back_photo || '') : ''));
  const path = `${design.id}/${version}/${size}-${tall}-${heel}-${sheila ? 'sh' : 'nosh'}-${skin}${view === 'front' ? '' : '-' + view}-hd.jpg`;
  const pub = sb.storage.from('tryon').getPublicUrl(path).data.publicUrl;

  // The default look (M, average height, black heels, sheila) is the design's cover in the gallery.
  const isDefault = view === 'front' && skin === 'fair' && size === 'm' && tall === 'avg' && heel === 'black7' && sheila;
  const setCover = async () => {
    if (isDefault && design.cover_url !== pub) await sb.from('designs').update({ cover_url: pub }).eq('id', design.id);
  };

  const head = await fetch(pub, { method: 'HEAD' });
  if (head.ok) {
    await setCover();
    return json({ url: pub, cached: true });
  }

  const auth = req.headers.get('Authorization') || '';
  let trusted = auth === `Bearer ${Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')}`;
  if (!trusted && auth.startsWith('Bearer ')) {
    const { data: u } = await sb.auth.getUser(auth.slice(7)).catch(() => ({ data: { user: null } }));
    trusted = u?.user?.email === 'admin@abaya.app';
  }
  if (!trusted) return json({ not_ready: true });

  const shoes = HEELS[heel];
  const length =
    design.length === 'floor' ? 'floor-length, touching the floor' : design.length === 'midi' ? 'mid-calf length' : 'ankle length';
  const prompt = [
    `Full-length fashion photo, head to toe, of a ${HEIGHT[tall]}, ${BUILD[size]} Gulf Arab woman with ${SKIN[skin]}, modelling modest fashion.`,
    `She wears exactly this abaya, ${length}, keeping every detail of the garment: collar, sleeves, buttons, pockets, seams, fabric texture and colour.`,
    sheila ? 'A matching black chiffon sheila hijab fully covers her hair and neck.' : 'Her hair is neatly styled.',
    shoes ? `She wears ${shoes}, visible below the hem.` : 'She wears simple flat shoes.',
    view === 'side'
      ? 'Three-quarter side view: her body is turned about 60 degrees to the side, showing the side profile of the abaya and how the sleeve and fabric fall.'
      : view === 'back'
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
      inputs: {
        product_image: photo,
        prompt,
        aspect_ratio: '2:3',
        resolution: '2k', // sharp when customers zoom in; same price as 1k
        generation_mode: 'balanced',
        output_format: 'jpeg',
        return_base64: true,
      },
    }),
  });
  const started = await run.json().catch(() => ({}));
  if (!run.ok || !started.id) return json({ error: 'provider', detail: started?.error ?? run.status }, 502);

  const deadline = Date.now() + 110_000;
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 3000));
    const st = await fetch(`https://api.fashn.ai/v1/status/${started.id}`, { headers: { Authorization: `Bearer ${key}` } });
    const s = await st.json().catch(() => ({}));
    if (s.status === 'failed') return json({ error: 'provider', detail: s.error?.message ?? 'failed' }, 502);
    if (s.status === 'completed' && s.output?.[0]) {
      const out: string = s.output[0];
      const b64 = out.includes(',') ? out.split(',')[1] : out;
      const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
      const up = await sb.storage.from('tryon').upload(path, bytes, { contentType: 'image/jpeg', upsert: true });
      if (up.error) return json({ error: 'storage', detail: up.error.message }, 500);
      await setCover();
      return json({ url: pub, cached: false });
    }
  }
  return json({ error: 'timeout' }, 504);
});
