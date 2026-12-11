import { useEffect, useState } from 'react';
import * as api from '../api';
import { piLogin } from '../pi';
import { statusLabel, services } from '../data';
import { Icon } from '../icons';
import { Empty, ErrorBox, Loading } from '../ui';
import type { Nav } from '../types';
import { TestReceiveAdmin, TestReceiveCard } from './TestReceive';

type ProfileProps = Nav & { user: string | null; role: string; onSession: (u: string | null, r: string) => void };

export function Profile({ go, user, role, onSession }: ProfileProps) {
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const connect = async () => {
    setBusy(true); setErr('');
    try {
      const d = await api.login(await piLogin());
      api.setSession(d.token, d.username, d.role);
      onSession(d.username, d.role || 'user');
    } catch (e) { setErr(api.errMsg(e) || 'Connexion impossible'); } finally { setBusy(false); }
  };
  const out = () => { api.setSession(null); onSession(null, 'user'); };
  const item = (icon: string, label: string, onClick: () => void) => (
    <button key={label} className="menu-item" onClick={onClick}><Icon name={icon} size={20} /><span className="grow">{label}</span><Icon name="chevron" size={16} /></button>
  );
  return (
    <>
      <div className="card profile-head">
        <span className="avatar">{user ? user.slice(0, 1).toUpperCase() : <Icon name="user" size={28} />}</span>
        <div>
          <b>{user ? user : 'Non connecté'}</b>
          <span className="muted block">{user ? (role === 'admin' ? 'Administrateur' : 'Identité vérifiée via Pi') : 'Connexion avec Pi uniquement'}</span>
        </div>
      </div>
      {err && <ErrorBox text={err} />}
      {!user && (
        <>
          <button className="gold wide" onClick={connect} disabled={busy}>{busy ? 'Connexion…' : 'Se connecter avec Pi'}</button>
          <p className="muted">La connexion s’effectue dans Pi Browser. DIFPROGLOBAL ne vous demandera jamais la phrase secrète de votre portefeuille.</p>
        </>
      )}
      {user && <TestReceiveCard />}
      <div className="card menu">
        {item('doc', 'Mes demandes', () => go({ name: 'requests' }))}
        {item('globe', 'Opportunités', () => go({ name: 'opportunities' }))}
        {role === 'admin' && user && item('admin', 'Espace administrateur', () => go({ name: 'admin' }))}
      </div>
      <div className="card menu">
        {item('users', 'À propos de DIFPROGLOBAL', () => go({ name: 'about' }))}
        {item('phone', 'Contact', () => go({ name: 'contact' }))}
        {item('help', 'Questions fréquentes', () => go({ name: 'faq' }))}
        {item('doc', 'Conditions d’utilisation', () => go({ name: 'terms' }))}
        {item('shield', 'Confidentialité', () => go({ name: 'privacy' }))}
      </div>
      {user && <button className="outline wide" onClick={out}><Icon name="logout" size={18} /> Déconnexion</button>}
    </>
  );
}

const STATUSES = Object.keys(statusLabel);

const num = (v: FormDataEntryValue | null) => Number(String(v || '').replace(',', '.'));

export function Admin() {
  const [rows, setRows] = useState<any[] | null>(null);
  const [fee, setFee] = useState<number | null>(null);
  const [fees, setFees] = useState<Record<string, number>>({});
  const [err, setErr] = useState('');
  const [note, setNote] = useState('');
  const [filter, setFilter] = useState('');
  const load = () => api.adminList().then(d => { setRows(d.requests); setFee(d.quote_fee_pi ?? null); setFees(d.quote_fees || {}); }).catch(e => setErr(api.errMsg(e)));
  useEffect(() => { load(); }, []);
  const run = async (fn: () => Promise<unknown>, ok: string) => {
    setErr(''); setNote('');
    try { await fn(); setNote(ok); await load(); } catch (e) { setErr(api.errMsg(e)); }
  };
  const change = (reference: string, status: string) => run(() => api.adminSetStatus(reference, status), 'Statut mis à jour, client prévenu.');
  if (!rows && !err) return <Loading />;
  const shown = (rows || []).filter(r => !filter || r.status === filter);
  return (
    <>
      <TestReceiveAdmin />
      <p className="muted">Les droits sont vérifiés par le serveur à chaque action. Chaque changement est consigné et notifie le client.</p>
      <form className="card form" onSubmit={e => {
        e.preventDefault();
        const fd = new FormData(e.currentTarget);
        const changes: [string, number][] = [];
        for (const s of services) { const n = Number(fd.get('fee:' + s.name) || 0); if (n !== (fees[s.name] || 0)) changes.push([s.name, n]); }
        run(async () => { for (const [name, n] of changes) await api.adminSetFee(n, name); }, changes.length ? 'Frais enregistrés.' : 'Aucun changement.');
      }}>
        <b>Frais de demande de devis, par service</b>
        <span className="muted">Le client les paie en π avant l’envoi de sa demande ; le prestataire ne voit la demande qu’après ce paiement. Entre 0,1 et 0,5 π. « Aucun » = demande gratuite pour ce service.</span>
        {services.map(s => (
          <label key={s.id}>{s.name}
            <select className="field" name={'fee:' + s.name} defaultValue={String(fees[s.name] ?? '')}>
              <option value="">Aucun frais</option>
              {[0.1, 0.2, 0.3, 0.4, 0.5].map(v => <option key={v} value={String(v)}>{String(v).replace('.', ',')} π</option>)}
            </select>
          </label>
        ))}
        <button className="gold sm">Enregistrer les frais</button>
        {fee ? <span className="muted">Montant général déjà enregistré : {fee} π (s’applique aux services sans montant propre).</span> : null}
      </form>
      <div className="chips" role="group" aria-label="Filtrer par statut">
        <button className={'chip' + (filter === '' ? ' on' : '')} onClick={() => setFilter('')}>Toutes ({(rows || []).length})</button>
        {STATUSES.map(s => <button key={s} className={'chip' + (filter === s ? ' on' : '')} onClick={() => setFilter(s)}>{statusLabel[s]}</button>)}
      </div>
      {note && <div className="card note" role="status">{note}</div>}
      {err && <ErrorBox text={err} />}
      {rows && shown.length === 0 && <Empty title="Aucune demande" text="Les demandes des clients apparaîtront ici (après paiement des frais, s’il y en a)." />}
      <div className="stack">
        {shown.map(r => {
          const locked = r.payment_status === 'paid' || r.payment_status === 'pending' || r.status === 'refused';
          return (
            <div key={r.reference} className="card form">
              <b>{r.service}</b>
              <span className="muted">{r.reference} · {r.profiles?.username || 'inconnu'} · {new Date(r.created_at).toLocaleDateString('fr-FR')}</span>
              <p>{r.description}</p>
              {(r.location || r.budget) && <span className="muted">{[r.location, r.budget].filter(Boolean).join(' · ')}</span>}
              {r.fee_pi && <span className="st done">Frais de demande payés · {Number(r.fee_pi)} π</span>}
              <form className="form" onSubmit={e => { e.preventDefault(); const f = new FormData(e.currentTarget); run(() => api.adminQuote(r.reference, num(f.get('amount')), String(f.get('details') || '')), 'Devis envoyé au client.'); }}>
                <label>Détails du devis
                  <textarea className="field" name="details" rows={4} maxLength={2000} defaultValue={r.quote_details ?? ''} disabled={locked} placeholder="Ce qui est inclus, délais, conditions…" />
                </label>
                <label>Prix du devis (π)
                  <input className="field" name="amount" inputMode="decimal" defaultValue={r.amount_pi ?? ''} disabled={locked} placeholder="Ex. 2.5" />
                </label>
                <button className="gold sm" disabled={locked}>{r.status === 'quote_sent' ? 'Renvoyer le devis' : 'Envoyer le devis au client'}</button>
              </form>
              {r.payment_status === 'paid' && <span className="st done">Devis payé · {Number(r.amount_pi)} π</span>}
              {r.payment_status === 'pending' && <span className="st quote_sent">Paiement en cours</span>}
              {r.payment_status === 'paid' && (
                <form className="form" onSubmit={e => { e.preventDefault(); const f = new FormData(e.currentTarget); run(() => api.adminSchedule(r.reference, String(f.get('date') || ''), String(f.get('note') || '')), 'Service programmé, client prévenu.'); }}>
                  <label>Date du service
                    <input className="field" type="date" name="date" required defaultValue={r.scheduled_for ?? ''} />
                  </label>
                  <label>Précisions (facultatif)
                    <input className="field" name="note" maxLength={500} defaultValue={r.schedule_note ?? ''} placeholder="Heure, lieu, consignes…" />
                  </label>
                  <button className="gold sm">{r.status === 'scheduled' ? 'Modifier la programmation' : 'Programmer le service'}</button>
                </form>
              )}
              <label>Statut
                <select className="field" value={r.status} onChange={e => change(r.reference, e.target.value)}>
                  {STATUSES.map(s => <option key={s} value={s}>{statusLabel[s]}</option>)}
                </select>
              </label>
            </div>
          );
        })}
      </div>
    </>
  );
}
