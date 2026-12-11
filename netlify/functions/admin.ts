import { db, json, verify, getFees, FEE_MIN, FEE_MAX } from './_lib';

const STATUSES = ['received', 'in_review', 'quote_sent', 'accepted', 'scheduled', 'done', 'refused'];
const LABELS: Record<string, string> = { received: 'reçue', in_review: 'en cours d’examen', quote_sent: 'devis envoyé', accepted: 'acceptée', scheduled: 'programmée', done: 'terminée', refused: 'refusée' };
const COLS = 'reference,service,description,location,budget,status,created_at,amount_pi,payment_status,quote_details,fee_pi,fee_status,scheduled_for,schedule_note,profiles(username)';

// Le rôle est relu en base à chaque appel : rien venant du navigateur ne donne de droits.
export const handler = async (e: any) => {
  const uid = verify(e.headers.authorization || e.headers.Authorization);
  if (!uid) return json(401, { error: 'Connexion requise' });
  const sb = db();
  const { data: me } = await sb.from('profiles').select('role').eq('pi_uid', uid).single();
  if (me?.role !== 'admin') return json(403, { error: 'Accès réservé aux administrateurs' });
  const log = (action: string, target: string) => sb.from('admin_logs').insert({ admin_uid: uid, action, target });

  if (e.httpMethod === 'GET') {
    const { data, error } = await sb.from('requests').select(COLS).order('created_at', { ascending: false }).limit(100);
    if (error) return json(500, { error: 'Lecture impossible' });
    // Une demande dont les frais ne sont pas réglés n'est pas encore transmise à l'administrateur.
    const visible = (data || []).filter((r: any) => !r.fee_pi || r.fee_status === 'paid');
    const f = await getFees(sb);
    return json(200, { requests: visible, quote_fee_pi: f.general, quote_fees: f.perService });
  }
  if (e.httpMethod === 'POST') {
    let b: any;
    try { b = JSON.parse(e.body || '{}'); } catch { return json(400, { error: 'Données invalides' }); }

    if (b.action === 'fee') {
      // Frais de demande de devis : un montant par service (champ « service »), ou un montant général si « service » est absent.
      // Entre 0,1 et 0,5 π ; vide ou 0 = supprimer (gratuit pour ce service).
      const n = b.amount === null || b.amount === '' || b.amount === undefined ? 0 : Number(b.amount);
      const svc = b.service === undefined ? '' : String(b.service).trim();
      if (!Number.isFinite(n) || n < 0 || (n > 0 && (n < FEE_MIN - 1e-9 || n > FEE_MAX + 1e-9))) return json(400, { error: `Les frais doivent être compris entre ${FEE_MIN} et ${FEE_MAX} π.` });
      if (b.service !== undefined && (!svc || svc.length > 120)) return json(400, { error: 'Service invalide' });
      const key = svc ? `quote_fee:${svc}` : 'quote_fee_pi';
      if (n === 0) await sb.from('app_settings').delete().eq('key', key);
      else await sb.from('app_settings').upsert({ key, value: String(n), updated_at: new Date().toISOString() }, { onConflict: 'key' });
      await log(`fee:${n}`, svc || 'général');
      return json(200, { ok: true });
    }

    if (b.action === 'quote') {
      // Devis : détails + prix fixés par l'administrateur, puis envoyés au client (qui paie ou refuse).
      const amount = Number(b.amount);
      const details = String(b.details || '').trim();
      if (typeof b.reference !== 'string' || !Number.isFinite(amount) || amount <= 0 || amount > 100000) return json(400, { error: 'Montant invalide' });
      if (details.length < 10 || details.length > 2000) return json(400, { error: 'Détails du devis requis (10 à 2000 caractères)' });
      const { data: row } = await sb.from('requests').select('pi_uid,reference,service,status,payment_status,fee_pi,fee_status').eq('reference', b.reference).single();
      if (!row) return json(404, { error: 'Demande introuvable' });
      if (row.fee_pi && row.fee_status !== 'paid') return json(409, { error: 'Les frais de demande ne sont pas encore réglés.' });
      if (row.payment_status !== 'none') return json(409, { error: 'Ce devis est déjà payé ou en cours de paiement.' });
      if (!['received', 'in_review', 'quote_sent'].includes(row.status)) return json(409, { error: 'Cette demande ne peut plus recevoir de devis.' });
      const { error } = await sb.from('requests').update({ amount_pi: amount.toFixed(7), quote_details: details, status: 'quote_sent', quote_sent_at: new Date().toISOString() })
        .eq('reference', b.reference).eq('payment_status', 'none');
      if (error) return json(500, { error: 'Devis non enregistré' });
      await sb.from('notifications').insert({ pi_uid: row.pi_uid, title: `Votre devis ${row.reference} (${row.service}) est prêt : ${amount} π. Ouvrez Mes demandes pour payer ou refuser.` });
      await log(`quote:${amount}`, row.reference);
      return json(200, { ok: true });
    }

    if (b.action === 'schedule') {
      // Programmation du service, seulement après paiement du devis.
      const date = String(b.date || '');
      const note = String(b.note || '').trim().slice(0, 500);
      if (typeof b.reference !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(date + 'T00:00:00Z'))) return json(400, { error: 'Date invalide' });
      const { data: row } = await sb.from('requests').select('pi_uid,reference,service,payment_status').eq('reference', b.reference).single();
      if (!row) return json(404, { error: 'Demande introuvable' });
      if (row.payment_status !== 'paid') return json(409, { error: 'Le devis doit être payé avant de programmer le service.' });
      const { error } = await sb.from('requests').update({ status: 'scheduled', scheduled_for: date, schedule_note: note || null }).eq('reference', b.reference).eq('payment_status', 'paid');
      if (error) return json(500, { error: 'Programmation non enregistrée' });
      await sb.from('notifications').insert({ pi_uid: row.pi_uid, title: `Votre service ${row.reference} (${row.service}) est programmé le ${date.split('-').reverse().join('/')}.${note ? ' ' + note : ''}` });
      await log(`schedule:${date}`, row.reference);
      return json(200, { ok: true });
    }

    if (b.amount !== undefined) {
      // Montant en Pi fixé par l'administrateur pour une demande (jamais par le client).
      const amount = Number(b.amount);
      if (typeof b.reference !== 'string' || !Number.isFinite(amount) || amount <= 0 || amount > 100000) return json(400, { error: 'Montant invalide' });
      const { data: row, error: e1 } = await sb.from('requests').update({ amount_pi: amount.toFixed(7) })
        .eq('reference', b.reference).neq('payment_status', 'paid').select('pi_uid,reference').single();
      if (e1 || !row) return json(404, { error: 'Demande introuvable ou déjà payée' });
      await sb.from('notifications').insert({ pi_uid: row.pi_uid, title: `Montant à payer pour la demande ${row.reference} : ${amount} π` });
      await log(`amount:${amount}`, row.reference);
      return json(200, { ok: true });
    }
    if (!STATUSES.includes(b.status) || typeof b.reference !== 'string') return json(400, { error: 'Statut ou référence invalide' });
    const { data: reqRow, error } = await sb.from('requests').update({ status: b.status })
      .eq('reference', b.reference).select('pi_uid,reference').single();
    if (error || !reqRow) return json(404, { error: 'Demande introuvable' });
    const n = await sb.from('notifications').insert({ pi_uid: reqRow.pi_uid, title: `Votre demande ${reqRow.reference} est ${LABELS[b.status]}` });
    const l = await log(`status:${b.status}`, reqRow.reference);
    if (n.error || l.error) console.error('admin: notification ou journal non enregistré', n.error?.code, l.error?.code);
    return json(200, { ok: true, notified: !n.error });
  }
  return json(405, { error: 'Méthode non autorisée' });
};
