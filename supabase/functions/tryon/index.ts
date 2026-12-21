// AI try-on: the designer's abaya worn by a model of the customer's build (FASHN product-to-model, 2K).
// Each look is made once and cached in the `tryon` bucket. Customers only ever get looks that are
// already made (the `prepare` function makes them all right after upload); only the logged-in admin
// may make a new one from here.
import { createClient } from 'npm:@supabase/supabase-js@2';
import { cachedLook, DESIGN_FIELDS, makeLook, normalize } from '../_shared/looks.ts';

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

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return json({ error: 'bad_request' }, 400);
  }
  const look = normalize(body);
  const sb = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
  const { data: design } = await sb.from('designs').select(DESIGN_FIELDS).eq('id', String(body.design_id || '')).maybeSingle();
  if (!design || !design.published) return json({ error: 'not_found' }, 404);
  if (!(design.photos || [])[0]) return json({ error: 'no_photo' }, 422);

  const url = await cachedLook(sb, design, look);
  if (url) return json({ url, cached: true });

  const auth = req.headers.get('Authorization') || '';
  let trusted = false;
  if (auth.startsWith('Bearer ')) {
    const { data: u } = await sb.auth.getUser(auth.slice(7)).catch(() => ({ data: { user: null } }));
    trusted = u?.user?.email === 'admin@abaya.app';
  }
  if (!trusted) return json({ not_ready: true });
  try {
    return json({ url: await makeLook(sb, design, look, key), cached: false });
  } catch (e) {
    return json({ error: 'provider', detail: String(e) }, 502);
  }
});
