import { createClient } from '@supabase/supabase-js';

function getSupabase() {
  const url = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '';
  const key =
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.SUPABASE_SECRET_KEY ||
    process.env.SUPABASE_ANON_KEY ||
    process.env.SUPABASE_PUBLISHABLE_KEY ||
    process.env.VITE_SUPABASE_ANON_KEY ||
    '';
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}

function isSupabaseEnvConfigured(): boolean {
  const url = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '';
  const key =
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.SUPABASE_SECRET_KEY ||
    process.env.SUPABASE_ANON_KEY ||
    process.env.SUPABASE_PUBLISHABLE_KEY ||
    process.env.VITE_SUPABASE_ANON_KEY ||
    '';
  return Boolean(url && key && url.includes('supabase'));
}

function parseJsonBody(body: any): any {
  if (typeof body === 'string') {
    try { return JSON.parse(body); } catch { return null; }
  }
  return body || {};
}

const SETTINGS_ID = 'default';

export default async function handler(req: any, res: any) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  res.setHeader('Cache-Control', 'no-store');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  if (!isSupabaseEnvConfigured()) {
    if (req.method === 'GET') return res.status(200).json({ settings: null });
    return res.status(503).json({ error: 'Supabase not configured. Add VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY in Vercel.' });
  }

  try {
    const supabase = getSupabase();

    if (req.method === 'GET') {
      const { data, error } = await supabase
        .from('system_settings')
        .select('*')
        .eq('id', SETTINGS_ID)
        .maybeSingle();

      if (error) throw error;
      return res.status(200).json({ settings: data || null });
    }

    if (req.method === 'POST' || req.method === 'PUT') {
      const body = parseJsonBody(req.body);
      if (body === null) {
        return res.status(400).json({ error: 'Invalid JSON body' });
      }

      const settings = body.settings || body;
      if (!settings || typeof settings !== 'object') {
        return res.status(400).json({ error: 'Settings payload is required' });
      }

      // If scheduled dispatch time was changed, clear sent locks so the new schedule triggers cleanly
      try {
        const { data: existing } = await supabase
          .from('system_settings')
          .select('daily_digest')
          .eq('id', SETTINGS_ID)
          .maybeSingle();

        const oldTime = existing?.daily_digest?.scheduled_time;
        const newTime = settings?.daily_digest?.scheduled_time;
        if (newTime && newTime !== oldTime) {
          await supabase.from('digest_locks').delete().like('lock_key', 'canteen:digest:sent:%');
        }
      } catch (clearErr) {
        console.warn('[settings] Failed to clear digest locks:', clearErr);
      }

      const payload = {
        ...settings,
        id: SETTINGS_ID,
        updated_at: new Date().toISOString(),
      };

      const { error: upsertErr } = await supabase
        .from('system_settings')
        .upsert(payload, { onConflict: 'id' });

      if (upsertErr) throw upsertErr;

      return res.status(200).json({ ok: true, settings: payload });
    }

    return res.status(405).json({ error: 'Method not allowed' });
  } catch (error: any) {
    console.error('Settings API error:', error);
    return res.status(500).json({
      error: 'Failed to process settings request',
      details: error?.message || String(error),
    });
  }
}
