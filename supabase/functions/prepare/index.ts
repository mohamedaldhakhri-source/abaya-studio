// Prepares everything a customer can look at for one abaya, once, right after the designer saves it:
// the model photo for every body x heels x view, and (if 360 is on) the turning video for every body x heels.
// Runs in the background in rounds of ~2 minutes and chains itself until all is ready.
// Safe to call any time: a lock lets only one round run, and finished work is never paid for again.
import { createClient } from 'npm:@supabase/supabase-js@2';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

// Keep in step with LOOK_WEIGHTS / HEELS in src/main.js. Weight 62 = the default (cover) body.
const WEIGHTS = [62, 52, 85];
const HEELS = ['black7', 'none', 'nude7', 'black10', 'gold10'];
const VIEWS = ['front', 'side', 'back'];
const LOOKS = VIEWS.flatMap((view) => WEIGHTS.flatMap((weight) => HEELS.map((heel) => ({ weight, heel, view }))));
const MAX_ROUNDS = 30;

const URL_ = Deno.env.get('SUPABASE_URL')!;
const SERVICE = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const sb = createClient(URL_, SERVICE);
const call = async (fn: string, body: unknown) => {
  const r = await fetch(`${URL_}/functions/v1/${fn}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${SERVICE}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  return r.json().catch(() => ({}));
};

async function round(id: string, n: number) {
  const t0 = Date.now();
  const { data: d } = await sb.from('designs').select('id, published, spin360, photos').eq('id', id).maybeSingle();
  if (!d || !d.published || !(d.photos || []).length) return;

  const queue = [...LOOKS];
  let img = 0;
  let vid = 0;
  const failed: string[] = [];
  const worker = async () => {
    while (queue.length && Date.now() - t0 < 75_000) {
      const look = queue.shift()!;
      const r = await call('tryon', { design_id: id, height: 160, sheila: true, skin: 'fair', ...look });
      if (!r.url) {
        failed.push(`${look.weight}-${look.heel}-${look.view}`);
        continue;
      }
      img++;
      if (d.spin360 && look.view === 'front') {
        const t = await call('turntable', { design_id: id, src: r.url });
        if (t.status === 'ready') vid++;
      }
    }
  };
  await Promise.all([worker(), worker(), worker(), worker()]);

  const vidTotal = d.spin360 ? WEIGHTS.length * HEELS.length : 0;
  const complete = img === LOOKS.length && vid === vidTotal;
  await sb
    .from('designs')
    .update({ prep: { img, imgTotal: LOOKS.length, vid, vidTotal, complete, at: new Date().toISOString() }, prep_lock: null })
    .eq('id', id);
  if (!complete && n < MAX_ROUNDS) {
    // Give running videos a moment, then the next round picks up where this one stopped.
    if (!queue.length) await new Promise((r) => setTimeout(r, 20_000));
    await call('prepare', { design_id: id, round: n + 1 });
  }
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  let body: { design_id?: string; round?: number };
  try {
    body = await req.json();
  } catch {
    return json({ error: 'bad_request' }, 400);
  }
  const id = String(body.design_id || '');
  const n = req.headers.get('Authorization') === `Bearer ${SERVICE}` ? Number(body.round) || 0 : 0;
  const { data: d } = await sb.from('designs').select('prep').eq('id', id).maybeSingle();
  if (!d) return json({ error: 'not_found' }, 404);
  if (d.prep?.complete) return json({ status: 'complete', prep: d.prep });
  // One round at a time.
  const now = new Date();
  const { data: claimed } = await sb
    .from('designs')
    .update({ prep_lock: new Date(now.getTime() + 160_000).toISOString() })
    .eq('id', id)
    .or(`prep_lock.is.null,prep_lock.lt."${now.toISOString()}"`)
    .select('id');
  if (!claimed?.length) return json({ status: 'running', prep: d.prep });
  // @ts-ignore EdgeRuntime is provided by Supabase
  EdgeRuntime.waitUntil(round(id, n).catch(() => sb.from('designs').update({ prep_lock: null }).eq('id', id)));
  return json({ status: 'started', prep: d.prep });
});
