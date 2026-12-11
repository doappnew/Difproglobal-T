import { createHmac, timingSafeEqual } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';

export const db = () =>
  createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } });

export const json = (statusCode: number, body: unknown) => ({
  statusCode, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
});

const mac = (p: string) => createHmac('sha256', process.env.SESSION_SECRET!).update(p).digest();

export function sign(uid: string): string {
  const p = Buffer.from(JSON.stringify({ uid, exp: Math.floor(Date.now() / 1000) + 7 * 86400 })).toString('base64url');
  return `${p}.${mac(p).toString('base64url')}`;
}

export function verify(header?: string): string | null {
  try {
    const [p, s] = (header || '').replace('Bearer ', '').split('.');
    if (!p || !s) return null;
    const given = Buffer.from(s, 'base64url'), want = mac(p);
    if (given.length !== want.length || !timingSafeEqual(given, want)) return null;
    const d = JSON.parse(Buffer.from(p, 'base64url').toString());
    return d.exp > Date.now() / 1000 ? String(d.uid) : null;
  } catch { return null; }
}

type Sb = ReturnType<typeof db>;
// Frais de demande de devis (π) : réglage de l'administrateur. Un montant par service (clé « quote_fee:<service> »)
// et, au besoin, un montant général (« quote_fee_pi »). Absent = demande gratuite. Aucune valeur par défaut.
export const FEE_MIN = 0.1, FEE_MAX = 0.5;
const num = (v: unknown) => { const n = Number(v); return Number.isFinite(n) && n > 0 ? n : null; };
export async function getFees(sb: Sb): Promise<{ general: number | null; perService: Record<string, number> }> {
  const { data } = await sb.from('app_settings').select('key,value');
  const perService: Record<string, number> = {}; let general: number | null = null;
  for (const r of (data || []) as any[]) {
    if (r.key === 'quote_fee_pi') general = num(r.value);
    else if (String(r.key).startsWith('quote_fee:') && num(r.value)) perService[String(r.key).slice(10)] = num(r.value)!;
  }
  return { general, perService };
}
export async function getFee(sb: Sb, service?: string): Promise<number | null> {
  const f = await getFees(sb);
  return (service && f.perService[service]) || f.general;
}
// Notification à tous les administrateurs (nouvelle demande, devis accepté…).
export async function notifyAdmins(sb: Sb, title: string) {
  const { data } = await sb.from('profiles').select('pi_uid').eq('role', 'admin');
  const rows = (data || []).map((a: any) => ({ pi_uid: a.pi_uid, title }));
  if (rows.length) await sb.from('notifications').insert(rows);
}
