// 360° turntable video: the model from the design's cover photo turns around in place.
// One video per design (made once, ~12 FASHN credits), stored in the `tryon` bucket.
// Each call moves the job forward: start -> check -> store. Safe to call from any page view.
import { createClient } from 'npm:@supabase/supabase-js@2';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return json({ error: 'method' }, 405);
  const key = Deno.env.get('FASHN_API_KEY');
  if (!key) return json({ error: 'not_configured' }, 503);

  let body: { design_id?: string };
  try {
    body = await req.json();
  } catch {
    return json({ error: 'bad_request' }, 400);
  }
  const sb = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
  const { data: d } = await sb
    .from('designs')
    .select('id, published, cover_url, video_url, video_job, video_src')
    .eq('id', String(body.design_id || ''))
    .maybeSingle();
  if (!d || !d.published) return json({ error: 'not_found' }, 404);
  if (!d.cover_url) return json({ status: 'waiting_cover' });

  // Up to date.
  if (d.video_url && d.video_src === d.cover_url) return json({ status: 'ready', url: d.video_url });

  // A job for the current cover is running: check it.
  if (d.video_job && d.video_src === d.cover_url) {
    const st = await fetch(`https://api.fashn.ai/v1/status/${d.video_job}`, { headers: { Authorization: `Bearer ${key}` } });
    const s = await st.json().catch(() => ({}));
    if (s.status === 'failed') {
      await sb.from('designs').update({ video_job: null, video_src: null }).eq('id', d.id);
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
      await sb.from('designs').update({ video_url: url, video_job: null }).eq('id', d.id);
      return json({ status: 'ready', url });
    }
    return json({ status: 'processing' });
  }

  // Start a new job. Claim it first so two visitors don't start two videos.
  const { data: claimed } = await sb
    .from('designs')
    .update({ video_src: d.cover_url, video_job: 'starting' })
    .eq('id', d.id)
    .or(`video_src.is.null,video_src.neq."${d.cover_url}"`)
    .select('id');
  if (!claimed?.length) return json({ status: 'processing' });

  const run = await fetch('https://api.fashn.ai/v1/run', {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model_name: 'image-to-video',
      inputs: {
        image: d.cover_url,
        end_image: d.cover_url,
        prompt: 'The model slowly turns around in place a full 360 degrees, showing the abaya from every side, then faces the camera again. Static camera.',
        duration: 10,
        resolution: '1080p',
      },
    }),
  });
  const started = await run.json().catch(() => ({}));
  if (!run.ok || !started.id) {
    await sb.from('designs').update({ video_src: null, video_job: null }).eq('id', d.id);
    return json({ error: 'provider', detail: started?.error ?? run.status }, 502);
  }
  await sb.from('designs').update({ video_job: started.id }).eq('id', d.id);
  return json({ status: 'processing' });
});
