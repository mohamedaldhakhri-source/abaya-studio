// Prepares everything a customer can look at, once, right after the designer saves an abaya:
// the model photo for every body x heels x view.
// Called every minute by pg_cron (no body: every unfinished abaya) and by the site (one abaya).
// Each call works for up to ~2 minutes, then the next call carries on. A lock lets only one run per
// abaya at a time, and anything already made is never paid for again.
import { createClient } from 'npm:@supabase/supabase-js@2';
import { cachedLook, DESIGN_FIELDS, makeLook, normalize, video } from '../_shared/looks.ts';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

// One fixed model per abaya, set by the designer (height, weight, shoes; default 160 cm, 44 kg, black heels).
// Front, both sides and back photos (4 credits) and, if 360 is on, one 1080p video (6 credits).
const VIEWS = ['front', 'side', 'back', 'side2'];
const looksFor = (d: any) =>
  VIEWS.map((view) =>
    normalize({ height: d.model_height ?? 160, weight: d.model_weight ?? 44, heel: d.model_heel || 'black7', view, sheila: true, skin: 'fair' }),
  );
const BUDGET = 120_000;

const sb = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
const KEY = Deno.env.get('FASHN_API_KEY') || '';

async function prepare(id: string, t0: number) {
  const { data: d } = await sb.from('designs').select(DESIGN_FIELDS).eq('id', id).maybeSingle();
  if (!d || !d.published || !(d.photos || []).length) return;
  const LOOKS = looksFor(d);

  const urlsMap = new Map<number, string>();
  const missing: number[] = [];
  for (let i = 0; i < LOOKS.length; i++) {
    const u = await cachedLook(sb, d, LOOKS[i]).catch(() => null);
    if (u) urlsMap.set(i, u);
    else missing.push(i);
  }
  // Make what is missing, a few at a time, while there is time left in this run.
  const worker = async () => {
    while (missing.length && Date.now() - t0 < BUDGET - 60_000) {
      const i = missing.shift()!;
      try {
        urlsMap.set(i, await makeLook(sb, d, LOOKS[i], KEY, BUDGET - (Date.now() - t0)));
      } catch (e) {
        console.error('look failed', i, String(e));
      }
    }
  };
  await Promise.all([worker(), worker(), worker(), worker()]);

  let vid = 0;
  let vidTotal = 0;
  let videoUrl: string | null = null;
  if (d.spin360) {
    vidTotal = 1;
    const front = urlsMap.get(LOOKS.findIndex((l) => l.view === 'front'));
    if (front) {
      const v = await video(sb, d, front, KEY, true).catch(() => ({ status: 'failed' }));
      if (v.status === 'ready') {
        vid = 1;
        videoUrl = (v as any).url || null;
      }
    }
  }
  const img = urlsMap.size;
  const complete = img === LOOKS.length && vid === vidTotal;
  // Which looks are ready, so the site only offers those (weight-heel-view).
  const urlsByView = Object.fromEntries([...urlsMap.entries()].map(([i, u]) => [LOOKS[i].view, u]));
  const ready = [...urlsMap.keys()].sort((x, y) => x - y).map((i) => `${LOOKS[i].weight}-${LOOKS[i].heel}-${LOOKS[i].view}`);
  await sb
    .from('designs')
    .update({
      // urls/video: direct links, so the site shows every view and the 360 without asking the server.
      prep: { img, imgTotal: LOOKS.length, vid, vidTotal, complete, ready, urls: urlsByView, video: videoUrl, at: new Date().toISOString() },
      prep_lock: null,
    })
    .eq('id', id);
}

async function claim(id: string) {
  const now = new Date();
  const { data } = await sb
    .from('designs')
    .update({ prep_lock: new Date(now.getTime() + BUDGET + 30_000).toISOString() })
    .eq('id', id)
    .or(`prep_lock.is.null,prep_lock.lt."${now.toISOString()}"`)
    .select('id');
  return !!data?.length;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (!KEY) return json({ error: 'not_configured' }, 503);
  const body = await req.json().catch(() => ({}));
  const t0 = Date.now();

  let ids: string[];
  if (body.design_id) ids = [String(body.design_id)];
  else {
    const { data } = await sb.from('designs').select('id, prep').eq('published', true).not('photos', 'is', null);
    ids = (data || []).filter((x) => !x.prep?.complete).map((x) => x.id);
  }
  const { data: rows } = await sb.from('designs').select('id, prep').in('id', ids.length ? ids : ['00000000-0000-0000-0000-000000000000']);
  const todo: string[] = [];
  for (const r of rows || []) if (!r.prep?.complete && (await claim(r.id))) todo.push(r.id);
  if (!todo.length) return json({ status: ids.length ? 'running_or_complete' : 'nothing_to_do' });

  // @ts-ignore EdgeRuntime is provided by Supabase
  EdgeRuntime.waitUntil(
    Promise.all(
      todo.slice(0, 2).map((id) =>
        prepare(id, t0).catch(async (e) => {
          console.error('prepare failed', id, String(e));
          await sb.from('designs').update({ prep_lock: null }).eq('id', id);
        }),
      ),
    ),
  );
  // Release claims beyond the two handled in this run.
  for (const id of todo.slice(2)) await sb.from('designs').update({ prep_lock: null }).eq('id', id);
  return json({ status: 'started', ids: todo.slice(0, 2) });
});
