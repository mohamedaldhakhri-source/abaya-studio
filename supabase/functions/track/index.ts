// Records one page view for the admin's visitor stats: country, region and city only.
// The visitor's IP is used once for the location lookup and is never stored.
import { createClient } from 'npm:@supabase/supabase-js@2';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

// When the location service can't answer, the browser's time zone still tells the country.
const TZ: Record<string, string> = {
  'Asia/Muscat': 'OM', 'Asia/Dubai': 'AE', 'Asia/Riyadh': 'SA', 'Asia/Qatar': 'QA', 'Asia/Kuwait': 'KW',
  'Asia/Bahrain': 'BH', 'Asia/Baghdad': 'IQ', 'Asia/Amman': 'JO', 'Africa/Cairo': 'EG', 'Asia/Beirut': 'LB',
  'Asia/Aden': 'YE', 'Europe/London': 'GB', 'America/New_York': 'US', 'Asia/Karachi': 'PK', 'Asia/Kolkata': 'IN',
  'Asia/Tehran': 'IR', 'Europe/Istanbul': 'TR', 'Africa/Casablanca': 'MA', 'Africa/Algiers': 'DZ', 'Africa/Tunis': 'TN',
};

const geoCache = new Map<string, { country?: string; country_code?: string; region?: string; city?: string }>();
const clean = (v: unknown, n = 80) => (typeof v === 'string' ? v.slice(0, n) : null);

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return new Response('method', { status: 405, headers: cors });
  const b = await req.json().catch(() => ({}));
  const sid = clean(b.sid, 40);
  if (!sid) return new Response('bad', { status: 400, headers: cors });

  const ip = (req.headers.get('x-forwarded-for') || '').split(',')[0].trim();
  let geo = geoCache.get(ip);
  if (!geo && ip) {
    try {
      const r = await fetch(`https://ipwho.is/${encodeURIComponent(ip)}?fields=success,country,country_code,region,city`, {
        signal: AbortSignal.timeout(2500),
      });
      const j = await r.json();
      if (j.success) geo = { country: j.country, country_code: j.country_code, region: j.region, city: j.city };
    } catch {
      /* fall back to the time zone below */
    }
    if (geo) {
      if (geoCache.size > 5000) geoCache.clear();
      geoCache.set(ip, geo);
    }
  }
  if (!geo?.country_code) {
    const cc = TZ[String(b.tz || '')];
    geo = cc ? { country_code: cc } : {};
  }

  const design = typeof b.design_id === 'string' && /^[0-9a-f-]{36}$/.test(b.design_id) ? b.design_id : null;
  const sb = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
  await sb.from('visits').insert({
    session_id: sid,
    page: clean(b.page, 120),
    design_id: design,
    country: clean(geo.country),
    country_code: clean(geo.country_code, 2),
    region: clean(geo.region),
    city: clean(geo.city),
    device: b.device === 'mobile' || b.device === 'tablet' ? b.device : 'desktop',
    referrer: clean(b.ref, 80),
  });
  return new Response('ok', { headers: cors });
});
