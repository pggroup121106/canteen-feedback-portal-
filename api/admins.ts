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

type AdminProfile = {
  id: string;
  employee_id?: string;
  email: string;
  full_name: string;
  role: 'super_admin' | 'it_admin' | 'hr_admin' | 'canteen_admin' | 'read_only_admin';
  location?: string;
  plant_id?: string;
  created_at?: string;
};

const SEED_IT_ADMIN: AdminProfile = {
  id: 'admin-it-1',
  email: 'software.2040@pgel.in',
  full_name: 'IT Admin',
  role: 'super_admin',
  created_at: new Date().toISOString(),
};

const LEGACY_IT_EMAIL = 'verify.software2040@pgel.in';

async function listAdmins(): Promise<AdminProfile[]> {
  const supabase = getSupabase();
  const { data, error } = await supabase
    .from('admin_users')
    .select('*')
    .order('created_at', { ascending: false });

  if (error) throw error;

  const admins = (data || []) as AdminProfile[];

  if (admins.length === 0) {
    await supabase.from('admin_users').upsert(SEED_IT_ADMIN, { onConflict: 'id' });
    return [SEED_IT_ADMIN];
  }

  let hasItAdmin = false;
  const result: AdminProfile[] = [];
  for (const a of admins) {
    if (a.email?.toLowerCase() === LEGACY_IT_EMAIL) {
      const migrated = { ...a, email: SEED_IT_ADMIN.email, full_name: a.full_name || 'IT Admin', role: 'super_admin' as const };
      await supabase.from('admin_users').upsert(migrated, { onConflict: 'id' });
      result.push(migrated);
      hasItAdmin = true;
    } else {
      if (a.email?.toLowerCase() === SEED_IT_ADMIN.email) hasItAdmin = true;
      result.push(a);
    }
  }

  if (!hasItAdmin) {
    await supabase.from('admin_users').upsert(SEED_IT_ADMIN, { onConflict: 'id' });
    result.unshift(SEED_IT_ADMIN);
  }

  return result;
}

export default async function handler(req: any, res: any) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  res.setHeader('Cache-Control', 'no-store');

  if (req.method === 'OPTIONS') return res.status(200).end();

  if (!isSupabaseEnvConfigured()) {
    if (req.method === 'GET') {
      return res.status(200).json({ admins: [SEED_IT_ADMIN], count: 1 });
    }
    return res.status(503).json({ error: 'Supabase not configured. Add VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY in Vercel.' });
  }

  try {
    const supabase = getSupabase();
    const body = parseJsonBody(req.body) || {};

    if (req.method === 'GET') {
      const admins = await listAdmins();
      return res.status(200).json({ admins, count: admins.length });
    }

    if (req.method === 'POST') {
      const admin = body.admin || body;
      if (!admin?.email || !admin?.id) {
        return res.status(400).json({ error: 'Admin id and email are required' });
      }
      const email = String(admin.email).trim().toLowerCase();
      const record = {
        ...admin,
        email,
        created_at: admin.created_at || new Date().toISOString(),
      };

      // Remove any duplicate email with different id
      await supabase.from('admin_users').delete().eq('email', email).neq('id', admin.id);
      const { error } = await supabase.from('admin_users').upsert(record, { onConflict: 'id' });
      if (error) throw error;

      const next = await listAdmins();
      return res.status(201).json({ admins: next, admin: record });
    }

    if (req.method === 'PUT') {
      const admin = body.admin || body;
      if (!admin?.id) {
        return res.status(400).json({ error: 'Admin id is required' });
      }
      const email = String(admin.email || '').trim().toLowerCase();
      const updates: Record<string, any> = { ...admin };
      if (email) updates.email = email;

      const { error } = await supabase.from('admin_users').update(updates).eq('id', admin.id);
      if (error) throw error;

      const next = await listAdmins();
      return res.status(200).json({ admins: next });
    }

    if (req.method === 'DELETE') {
      const id = body.id ? String(body.id) : '';
      if (!id) return res.status(400).json({ error: 'Admin id is required' });

      const current = await listAdmins();
      const target = current.find((a) => a.id === id);
      if (target?.role === 'super_admin') {
        const superCount = current.filter((a) => a.role === 'super_admin').length;
        if (superCount <= 1) {
          return res.status(400).json({ error: 'Cannot remove the last IT Admin' });
        }
      }

      const { error } = await supabase.from('admin_users').delete().eq('id', id);
      if (error) throw error;

      const next = await listAdmins();
      return res.status(200).json({ admins: next, deleted: 1 });
    }

    return res.status(405).json({ error: 'Method not allowed' });
  } catch (error: any) {
    console.error('Admins API error:', error);
    return res.status(500).json({
      error: 'Failed to process admin request',
      details: error?.message || String(error),
    });
  }
}
