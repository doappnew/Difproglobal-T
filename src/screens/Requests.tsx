import { useEffect, useState } from 'react';
import type { ChangeEvent, FormEvent } from 'react';
import * as api from '../api';
import { payRequest } from '../pi';
import { services, statusLabel } from '../data';
import { Empty, ErrorBox, Loading } from '../ui';
import type { Nav } from '../types';

type Props = Nav & { user: string | null };

const LoginNeeded = ({ go, text }: { go: Nav['go']; text: string }) => (
  <Empty title="Connexion requise" text={text} action={<button className="gold" onClick={() => go({ name: 'profile' })}>Aller au profil</button>} />
);

const fr = (d: string) => d.split('-').reverse().join('/');

export function Requests({ user, go }: Props) {
  const [rows, setRows] = useState<any[] | null>(null);
  const [err, setErr] = useState('');
  const [paying, setPaying] = useState('');
  const [note, setNote] = useState('');
  const [sure, setSure] = useState('');
  const load = () => api.listRequests().then(d => setRows(d.requests)).catch(e => setErr(api.errMsg(e)));
  useEffect(() => { if (user) load(); }, [user]);
  const pay = async (r: any, kind: 'fee' | 'service') => {
    setPaying(r.reference + kind); setErr(''); setNote('');
    try {
      await payRequest(r.reference, Number(kind === 'fee' ? r.fee_pi : r.amount_pi), kind);
      setNote(kind === 'fee' ? 'Frais reçus : votre demande ' + r.reference + ' est transmise.' : 'Paiement reçu pour ' + r.reference + '. Votre service va être programmé. Merci !');
      await load();
    } catch (e) { setErr(api.errMsg(e)); await load(); } finally { setPaying(''); }
  };
  const refuse = async (r: any) => {
    setErr(''); setNote('');
    try { await api.refuseQuote(r.reference); setNote('Devis ' + r.reference + ' refusé.'); setSure(''); await load(); }
    catch (e) { setErr(api.errMsg(e)); await load(); }
  };
  if (!user) return <LoginNeeded go={go} text="Connectez-vous avec Pi pour suivre vos demandes." />;
  if (!rows && err) return <ErrorBox text={err} />;
  if (!rows) return <Loading />;
  if (!rows.length) return <Empty title="Aucune demande" text="Vos demandes de devis apparaîtront ici avec leur statut." action={<button className="gold" onClick={() => go({ name: 'quote' })}>Demander un devis</button>} />;
  return (
    <div className="stack">
      {note && <div className="card note" role="status">{note}</div>}
      {err && <ErrorBox text={err} />}
      {rows.map(r => {
        const feeDue = r.fee_pi && r.fee_status !== 'paid' && r.status !== 'refused';
        const payable = !feeDue && r.amount_pi && r.payment_status !== 'paid' && r.status !== 'refused';
        return (
          <div key={r.reference} className="card req">
            <div className="req-top"><b>{r.service}</b><span className={'st ' + r.status}>{statusLabel[r.status] || r.status}</span></div>
            <span className="muted">Réf. {r.reference} · {new Date(r.created_at).toLocaleDateString('fr-FR')}</span>
            {feeDue && (
              <>
                <span className="muted">Frais de demande de devis : <b>{Number(r.fee_pi)} π</b>. Votre demande est transmise au prestataire une fois les frais payés dans Pi Browser.</span>
                <button className="gold" disabled={!!paying} onClick={() => pay(r, 'fee')}>{paying === r.reference + 'fee' ? 'Paiement en cours…' : `Payer les frais · ${Number(r.fee_pi)} π`}</button>
              </>
            )}
            {!feeDue && r.status === 'received' && !r.amount_pi && <span className="muted">Demande transmise. Le prestataire prépare votre devis.</span>}
            {r.quote_details && <div className="note"><b>Devis du prestataire</b><p className="pre">{r.quote_details}</p></div>}
            {r.payment_status === 'paid' && <span className="st done">Payé · {Number(r.amount_pi)} π</span>}
            {r.status === 'scheduled' && r.scheduled_for && <div className="note"><b>Service programmé le {fr(r.scheduled_for)}</b>{r.schedule_note && <p className="pre">{r.schedule_note}</p>}</div>}
            {payable && (
              <>
                <span className="muted">Montant du devis : <b>{Number(r.amount_pi)} π</b>. En payant, vous acceptez le devis ; vous confirmez le paiement dans Pi Browser.</span>
                <button className="gold" disabled={!!paying} onClick={() => pay(r, 'service')}>{paying === r.reference + 'service' ? 'Paiement en cours…' : `Payer ${Number(r.amount_pi)} π`}</button>
                {r.status === 'quote_sent' && r.payment_status === 'none' && (sure === r.reference
                  ? <div className="row"><button className="outline" onClick={() => refuse(r)}>Confirmer le refus</button><button className="link" onClick={() => setSure('')}>Annuler</button></div>
                  : <button className="outline" disabled={!!paying} onClick={() => setSure(r.reference)}>Refuser le devis</button>)}
              </>
            )}
          </div>
        );
      })}
    </div>
  );
}

export function Alerts({ user, go }: Props) {
  const [rows, setRows] = useState<any[] | null>(null);
  const [err, setErr] = useState('');
  useEffect(() => {
    if (!user) return;
    api.listNotifications().then(d => setRows(d.notifications)).catch(e => setErr(api.errMsg(e)));
  }, [user]);
  if (!user) return <LoginNeeded go={go} text="Connectez-vous avec Pi pour voir vos alertes." />;
  if (err) return <ErrorBox text={err} />;
  if (!rows) return <Loading />;
  if (!rows.length) return <Empty title="Aucune alerte" text="Les mises à jour de vos demandes apparaîtront ici." />;
  const read = async (n: any) => {
    if (n.read) return;
    try { await api.markRead(n.id); setRows(rows.map(r => (r.id === n.id ? { ...r, read: true } : r))); } catch (e) { setErr(api.errMsg(e)); }
  };
  return (
    <div className="stack">
      {rows.map(n => (
        <button key={n.id} className={'card alert' + (n.read ? ' read' : '')} onClick={() => read(n)}>
          <span className={'dot' + (n.read ? '' : ' new')} aria-hidden="true" />
          <span className="grow"><b>{n.title}</b><span className="muted block">{new Date(n.created_at).toLocaleString('fr-FR')} · {n.read ? 'Lue' : 'Non lue'}</span></span>
        </button>
      ))}
    </div>
  );
}

export function Quote({ user, go, service }: Props & { service?: string }) {
  const first = services.find(s => s.id === service)?.name || '';
  const [f, setF] = useState({ service: first, description: '', location: '', budget: '' });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [done, setDone] = useState<{ ref: string; fee: number | null; paid: boolean } | null>(null);
  const [fees, setFees] = useState<{ general: number | null; per: Record<string, number> }>({ general: null, per: {} });
  useEffect(() => { api.catalog().then(d => setFees({ general: d.quote_fee_pi ?? null, per: d.quote_fees || {} })).catch(() => {}); }, []);
  const fee: number | null = fees.per[f.service] || fees.general;
  if (!user) return <LoginNeeded go={go} text="Connectez-vous avec Pi pour envoyer une demande de devis." />;
  if (done) {
    const text = !done.fee
      ? 'Votre numéro de référence : ' + done.ref + '. Le prestataire prépare votre devis ; suivez la réponse dans Mes demandes et Alertes.'
      : done.paid
        ? 'Frais reçus. Votre demande ' + done.ref + ' est transmise au prestataire. Vous serez prévenu dès que le devis est prêt.'
        : 'Demande ' + done.ref + ' enregistrée, mais pas encore transmise : réglez les frais de ' + done.fee + ' π dans Mes demandes.';
    return <Empty title={done.fee && !done.paid ? 'Frais à payer' : 'Demande enregistrée'} text={text} action={<button className="gold" onClick={() => go({ name: 'requests' })}>Voir mes demandes</button>} />;
  }
  const submit = async (e: FormEvent) => {
    e.preventDefault(); setBusy(true); setErr('');
    try {
      const d = await api.createRequest(f);
      let paid = false;
      if (d.fee_pi) { try { await payRequest(d.reference, Number(d.fee_pi), 'fee'); paid = true; } catch { /* reste à payer dans Mes demandes */ } }
      setDone({ ref: d.reference, fee: d.fee_pi ? Number(d.fee_pi) : null, paid });
    } catch (x) { setErr(api.errMsg(x)); } finally { setBusy(false); }
  };
  const on = (k: 'service' | 'description' | 'location' | 'budget') => (e: ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value });
  return (
    <form onSubmit={submit} className="form">
      <p className="muted">Seules les informations utiles à votre demande sont demandées.</p>
      {fee && <div className="note">Frais de demande de devis : <b>{fee} π</b>, payés dans Pi Browser après l’envoi. Votre demande est transmise au prestataire une fois les frais reçus. Le prix du service vous sera ensuite proposé dans le devis : vous pourrez le payer ou le refuser.</div>}
      <label>Service recherché
        <select className="field" value={f.service} onChange={on('service')} required>
          <option value="">Choisir un service…</option>
          {services.map(s => <option key={s.id} value={s.name}>{s.name}</option>)}
        </select>
      </label>
      <label>Description du besoin
        <textarea className="field" rows={5} minLength={10} maxLength={2000} value={f.description} onChange={on('description')} required placeholder="Décrivez votre projet en quelques lignes" />
      </label>
      <label>Pays ou ville
        <input className="field" value={f.location} onChange={on('location')} maxLength={120} placeholder="Ex. Cameroun, Douala" />
      </label>
      <label>Budget indicatif (facultatif)
        <input className="field" value={f.budget} onChange={on('budget')} maxLength={60} />
      </label>
      {err && <ErrorBox text={err} />}
      <button className="gold wide" disabled={busy}>{busy ? 'Envoi…' : fee ? `Envoyer et payer les frais (${fee} π)` : 'Envoyer la demande'}</button>
    </form>
  );
}
