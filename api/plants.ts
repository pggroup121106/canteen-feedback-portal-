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

export default async function handler(req: any, res: any) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, PUT, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  res.setHeader('Cache-Control', 'no-store');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  if (!isSupabaseEnvConfigured()) {
    if (req.method === 'GET') return res.status(200).json({ plants: null });
    return res.status(503).json({ error: 'Supabase not configured. Add VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY in Vercel.' });
  }

  try {
    const supabase = getSupabase();

    if (req.method === 'GET') {
      const { data, error } = await supabase
        .from('plants')
        .select('*')
        .order('created_at', { ascending: true });

      if (error) throw error;
      return res.status(200).json({ plants: data && data.length > 0 ? data : null });
    }

    if (req.method === 'PUT') {
      const body = parseJsonBody(req.body);
      if (body === null) {
        return res.status(400).json({ error: 'Invalid JSON body' });
      }

      const plants = body?.plants;
      if (!Array.isArray(plants)) {
        return res.status(400).json({ error: 'plants array is required' });
      }

      const clean = plants.filter(
        (p: any) => p && typeof p === 'object' && typeof p.id === 'string' && p.id.trim()
      );

      if (clean.length > 0) {
        const { error: upsertErr } = await supabase.from('plants').upsert(clean, { onConflict: 'id' });
        if (upsertErr) throw upsertErr;
      }

      // Remove plants that are no longer in the list
      const keepIds = clean.map((p: any) => p.id);
      const { data: existingRows } = await supabase.from('plants').select('id');
      const toDelete = (existingRows || [])
        .map((r: any) => r.id)
        .filter((id: string) => !keepIds.includes(id));

      if (toDelete.length > 0) {
        await supabase.from('plants').delete().in('id', toDelete);
      }

      return res.status(200).json({ ok: true, plants: clean });
    }

    return res.status(405).json({ error: 'Method not allowed' });
  } catch (error: any) {
    console.error('Plants API error:', error);
    return res.status(500).json({
      error: 'Failed to process plants request',
      details: error?.message || String(error),
    });
  }
}
