// 360° turning video for one look (a front photo made by `tryon`/`prepare`). Videos are made once by
// `prepare`; this endpoint only returns ready ones (and finishes jobs that are already running).
import { createClient } from 'npm:@supabase/supabase-js@2';
import { video } from '../_shared/looks.ts';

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
  let body: { design_id?: string; src?: string };
  try {
    body = await req.json();
  } catch {
    return json({ error: 'bad_request' }, 400);
  }
  const sb = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
  const { data: d } = await sb.from('designs').select('id, published, cover_url').eq('id', String(body.design_id || '')).maybeSingle();
  if (!d || !d.published) return json({ error: 'not_found' }, 404);
  const src = String(body.src || d.cover_url || '');
  const prefix = sb.storage.from('tryon').getPublicUrl(`${d.id}/`).data.publicUrl;
  if (!src) return json({ status: 'waiting_cover' });
  if (!src.startsWith(prefix) || !/\.jpg$/.test(src) || /-(side2?|back)(-hd)?\.jpg$/.test(src) || src.includes('..'))
    return json({ error: 'bad_src' }, 400);
  return json(await video(sb, d, src, key, false));
});
