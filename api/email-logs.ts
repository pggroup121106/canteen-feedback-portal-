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

type EmailTier = 'admin' | 'hr' | 'plant_head' | 'top_management';

type EmailDeliveryLog = {
  id: string;
  timestamp: string;
  tier: EmailTier;
  recipient_email: string;
  recipient_name?: string;
  plant_id: string;
  plant_name: string;
  reporting_period: string;
  feedbacks_count: number;
  satisfied_count: number;
  unsatisfied_count: number;
  status: 'success' | 'failed';
  error_message?: string;
  message_id?: string;
  subject: string;
};

export default async function handler(req: any, res: any) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  res.setHeader('Cache-Control', 'no-store');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  if (!isSupabaseEnvConfigured()) {
    if (req.method === 'GET') return res.status(200).json({ ok: true, logs: [], total: 0 });
    return res.status(503).json({ error: 'Supabase not configured. Add VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY in Vercel.' });
  }

  try {
    const supabase = getSupabase();

    if (req.method === 'GET') {
      const tier = req.query?.tier ? String(req.query.tier).trim() : '';
      const plantId = req.query?.plant_id ? String(req.query.plant_id).trim() : '';

      let query = supabase
        .from('email_logs')
        .select('*')
        .order('timestamp', { ascending: false })
        .limit(200);

      if (tier && tier !== 'all') {
        query = query.eq('tier', tier);
      }

      const { data, error } = await query;
      if (error) throw error;

      let filtered = (data || []) as EmailDeliveryLog[];
      if (plantId && plantId !== 'all') {
        filtered = filtered.filter((l) => l.plant_id === plantId || l.plant_id === 'all');
      }

      return res.status(200).json({ ok: true, logs: filtered, total: filtered.length });
    }

    if (req.method === 'POST') {
      const body = parseJsonBody(req.body);
      if (body === null) {
        return res.status(400).json({ error: 'Invalid JSON body' });
      }

      const logEntry: EmailDeliveryLog = {
        id: body.id || `log-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        timestamp: body.timestamp || new Date().toISOString(),
        tier: body.tier || 'admin',
        recipient_email: body.recipient_email || 'unknown@pgel.in',
        recipient_name: body.recipient_name,
        plant_id: body.plant_id || 'all',
        plant_name: body.plant_name || 'All Plants',
        reporting_period: body.reporting_period || 'Last 24 Hours',
        feedbacks_count: Number(body.feedbacks_count) || 0,
        satisfied_count: Number(body.satisfied_count) || 0,
        unsatisfied_count: Number(body.unsatisfied_count) || 0,
        status: body.status === 'failed' ? 'failed' : 'success',
        error_message: body.error_message,
        message_id: body.message_id,
        subject: body.subject || 'Canteen Feedback Management Report',
      };

      const { error } = await supabase.from('email_logs').insert(logEntry);
      if (error) throw error;

      return res.status(201).json({ ok: true, log: logEntry });
    }

    if (req.method === 'DELETE') {
      const { error } = await supabase.from('email_logs').delete().neq('id', '');
      if (error) throw error;

      return res.status(200).json({ ok: true, message: 'Email delivery logs cleared' });
    }

    return res.status(405).json({ error: 'Method not allowed' });
  } catch (error: any) {
    console.error('[email-logs] API error:', error);
    return res.status(500).json({
      error: 'Failed to process email logs',
      details: error?.message || String(error),
    });
  }
}
