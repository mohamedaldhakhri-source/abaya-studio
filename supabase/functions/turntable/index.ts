// 360° turntable video for one look: the model in a front try-on image (made by `tryon`)
// turns around in place. One video per look (design + size + height + heels + sheila + skin),
// cached in the `tryon` bucket and in public.turntables. Each call moves the job forward:
// start -> check -> store. Safe to call from any page view.
import { createClient } from 'npm:@supabase/supabase-js@2';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

// New videos allowed per 24 hours across the whole site (cost guard: ~6 credits each).
const DAILY_LIMIT = 40;

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return json({ error: 'method' }, 405);
  const key = Deno.env.get('FASHN_API_KEY');
  if (!key) return json({ error: 'not_configured' }, 503);

  let body: { design_id?: string; src?: string };
  try {
    body = await req.json();
  } catch {
    return json({ error: 'bad_request' }, 400);
  }
  const sb = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
  const { data: d } = await sb
    .from('designs')
    .select('id, published, cover_url')
    .eq('id', String(body.design_id || ''))
    .maybeSingle();
  if (!d || !d.published) return json({ error: 'not_found' }, 404);

  // Only front try-on images of this design, made by our own `tryon` function.
  const src = String(body.src || d.cover_url || '');
  const prefix = sb.storage.from('tryon').getPublicUrl(`${d.id}/`).data.publicUrl;
  if (!src) return json({ status: 'waiting_cover' });
  if (!src.startsWith(prefix) || !/\.jpg$/.test(src) || /-(side|back)(-hd)?\.jpg$/.test(src) || src.includes('..'))
    return json({ error: 'bad_src' }, 400);

  const { data: row } = await sb.from('turntables').select('*').eq('src', src).maybeSingle();
  if (row?.url) return json({ status: 'ready', url: row.url });

  // Looks made before the HD photos keep their existing video (no need to pay for it again).
  if (!row && src.endsWith('-hd.jpg')) {
    const { data: old } = await sb.from('turntables').select('url').eq('src', src.replace(/-hd\.jpg$/, '.jpg')).maybeSingle();
    if (old?.url) return json({ status: 'ready', url: old.url });
  }

  if (row) {
    // Claimed but never started (crashed): free it after 2 minutes.
    if (row.job === 'starting' || !row.job) {
      if (Date.now() - Date.parse(row.created_at) > 120_000) await sb.from('turntables').delete().eq('src', src);
      return json({ status: 'processing' });
    }
    const st = await fetch(`https://api.fashn.ai/v1/status/${row.job}`, { headers: { Authorization: `Bearer ${key}` } });
    const s = await st.json().catch(() => ({}));
    if (s.status === 'failed') {
      await sb.from('turntables').delete().eq('src', src);
      return json({ status: 'failed', detail: s.error?.message ?? 'failed' });
    }
    if (s.status === 'completed' && s.output?.[0]) {
      const vid = await fetch(s.output[0]);
      if (!vid.ok) return json({ status: 'processing' });
      const bytes = new Uint8Array(await vid.arrayBuffer());
      const path = `${d.id}/turntable-${Date.now()}.mp4`;
      const up = await sb.storage.from('tryon').upload(path, bytes, { contentType: 'video/mp4', upsert: true });
      if (up.error) return json({ error: 'storage', detail: up.error.message }, 500);
      const url = sb.storage.from('tryon').getPublicUrl(path).data.publicUrl;
      await sb.from('turntables').update({ url, job: null }).eq('src', src);
      if (src === d.cover_url) await sb.from('designs').update({ video_url: url, video_src: src, video_job: null }).eq('id', d.id);
      return json({ status: 'ready', url });
    }
    return json({ status: 'processing' });
  }

  // Cost guard (the designer's default look is always allowed).
  if (src !== d.cover_url) {
    const since = new Date(Date.now() - 86_400_000).toISOString();
    const { count } = await sb.from('turntables').select('src', { count: 'exact', head: true }).gte('created_at', since);
    if ((count ?? 0) >= DAILY_LIMIT) return json({ status: 'limit' });
  }

  // Claim first so two visitors don't start two videos for the same look.
  const { error: claimErr } = await sb.from('turntables').insert({ src, design_id: d.id, job: 'starting' });
  if (claimErr) return json({ status: 'processing' });

  const run = await fetch('https://api.fashn.ai/v1/run', {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model_name: 'image-to-video',
      inputs: {
        image: src,
        end_image: src,
        prompt: 'The model slowly turns around in place a full 360 degrees, showing the abaya from every side, then faces the camera again. Static camera.',
        duration: 10,
        resolution: src === d.cover_url ? '1080p' : '720p',
      },
    }),
  });
  const started = await run.json().catch(() => ({}));
  if (!run.ok || !started.id) {
    await sb.from('turntables').delete().eq('src', src);
    return json({ error: 'provider', detail: started?.error ?? run.status }, 502);
  }
  await sb.from('turntables').update({ job: started.id }).eq('src', src);
  return json({ status: 'processing' });
});
