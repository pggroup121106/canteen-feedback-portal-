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

type StoredFeedback = Record<string, unknown> & {
  id: string;
  created_at: string;
};

export default async function handler(req: any, res: any) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  res.setHeader('Cache-Control', 'no-store');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  if (!isSupabaseEnvConfigured()) {
    if (req.method === 'GET') return res.status(200).json({ feedbacks: [], count: 0 });
    return res.status(503).json({ error: 'Supabase not configured. Add VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY in Vercel.' });
  }

  try {
    const supabase = getSupabase();

    if (req.method === 'GET') {
      const { data, error } = await supabase
        .from('feedback_entries')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(1000);

      if (error) throw error;
      const feedbacks = (data || []) as StoredFeedback[];
      return res.status(200).json({ feedbacks, count: feedbacks.length });
    }

    if (req.method === 'POST') {
      const body = parseJsonBody(req.body);
      if (body === null) {
        return res.status(400).json({ error: 'Invalid JSON body' });
      }

      if (Array.isArray(body.feedbacks)) {
        if (body.overwrite === true) {
          await supabase.from('feedback_entries').delete().neq('id', '');
        }
        const rows = body.feedbacks
          .filter((item: any) => item && typeof item === 'object')
          .map((item: any) => ({
            ...item,
            id:
              typeof item.id === 'string' && item.id.trim()
                ? item.id
                : `fb-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
            created_at:
              typeof item.created_at === 'string' && item.created_at.trim()
                ? item.created_at
                : new Date().toISOString(),
          }));

        if (rows.length > 0) {
          const { error } = await supabase.from('feedback_entries').upsert(rows, { onConflict: 'id' });
          if (error) throw error;
        }
        return res.status(201).json({ feedbacks: rows, count: rows.length });
      }

      const entry = body.feedback || body;
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
        return res.status(400).json({ error: 'Feedback payload is required' });
      }

      const record: StoredFeedback = {
        ...entry,
        id:
          typeof entry.id === 'string' && entry.id.trim()
            ? entry.id
            : `fb-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        created_at:
          typeof entry.created_at === 'string' && entry.created_at.trim()
            ? entry.created_at
            : new Date().toISOString(),
      };

      const { data, error } = await supabase
        .from('feedback_entries')
        .upsert(record, { onConflict: 'id' })
        .select()
        .single();

      if (error) throw error;
      console.log('Feedback saved', record.id, record.employee_name);
      return res.status(201).json({ feedback: data || record });
    }

    if (req.method === 'PUT') {
      const body = parseJsonBody(req.body);
      if (body === null) {
        return res.status(400).json({ error: 'Invalid JSON body' });
      }

      const { id, updates } = body;
      if (!id || !updates || typeof updates !== 'object') {
        return res.status(400).json({ error: 'Feedback id and updates object are required' });
      }

      const { data, error } = await supabase
        .from('feedback_entries')
        .update(updates)
        .eq('id', id)
        .select()
        .maybeSingle();

      if (error) throw error;
      if (!data) {
        return res.status(404).json({ error: 'Feedback entry not found' });
      }
      return res.status(200).json({ ok: true, feedback: data });
    }

    if (req.method === 'DELETE') {
      const body = parseJsonBody(req.body) || {};
      const action = req.query?.action || body.action;

      if (action === 'purge_72h') {
        const hours = Number(req.query?.hours || body.hours) || 72;
        const cutoffISO = new Date(Date.now() - hours * 60 * 60 * 1000).toISOString();
        const { data: deletedRows, error } = await supabase
          .from('feedback_entries')
          .delete()
          .lt('created_at', cutoffISO)
          .select('id');

        if (error) throw error;
        const purged = deletedRows?.length || 0;
        return res.status(200).json({
          ok: true,
          purged,
          message: `Successfully purged records older than ${hours} hours`,
        });
      }

      const ids: string[] = Array.isArray(body.ids)
        ? body.ids.map(String)
        : body.id
          ? [String(body.id)]
          : [];

      if (ids.length === 0) {
        return res.status(400).json({ error: 'Feedback id(s) required or specify action=purge_72h' });
      }

      const { data: deletedRows, error } = await supabase
        .from('feedback_entries')
        .delete()
        .in('id', ids)
        .select('id');

      if (error) throw error;
      return res.status(200).json({ ok: true, deleted: deletedRows?.length || 0 });
    }

    return res.status(405).json({ error: 'Method not allowed' });
  } catch (error: any) {
    console.error('Feedback API error:', error);
    return res.status(500).json({
      error: 'Failed to process feedback request',
      details: error?.message || String(error),
    });
  }
}
