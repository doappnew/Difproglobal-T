import { useEffect, useState } from 'react';
import * as api from '../api';
import { askReceiveScopes } from '../pi';
import { ErrorBox } from '../ui';

type St = { enabled?: boolean; state?: string; amount?: number; max?: number; txid?: string | null };

// Carte « Test de réception » (Testnet) : l'application envoie un petit montant de Test-Pi au pionnier connecté.
export function TestReceiveCard() {
  const [st, setSt] = useState<St | null>(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const load = () => api.testReceiveState().then(setSt).catch(() => setSt({ enabled: false, state: 'disabled' }));
  useEffect(() => { load(); }, []);
  if (!st || !st.enabled || st.state === 'disabled') return null;

  const claim = async () => {
    setBusy(true); setErr('');
    try {
      await askReceiveScopes();
      await api.testReceiveClaim();
      setDone(true);
    } catch (e) { setErr(api.errMsg(e)); } finally { setBusy(false); load(); }
  };

  return (
    <div className="card form">
      <b>Test de réception (Testnet)</b>
      <p className="muted">Test réservé aux premiers pionniers : l’application vous envoie {st.amount ?? 0.1} Test-Pi, une seule fois. Ce ne sont pas de vrais π.</p>
      {err && <ErrorBox text={err} />}
      {st.state === 'available' && <button className="gold wide" onClick={claim} disabled={busy}>{busy ? 'Envoi en cours…' : `Recevoir ${st.amount ?? 0.1} Test-Pi`}</button>}
      {st.state === 'received' && <span className="st done">{done ? 'Reçu. Merci pour votre test !' : 'Vous avez déjà reçu votre paiement de test.'}</span>}
      {st.state === 'pending' && <span className="st quote_sent">Paiement en cours de finalisation. Revenez dans quelques minutes.</span>}
      {st.state === 'full' && <span className="muted">Toutes les places du test sont prises.</span>}
      {st.state === 'closed' && <span className="muted">Le test de réception est clôturé.</span>}
    </div>
  );
}

// Suivi pour l'administrateur : liste des envois et bouton de clôture (droits revérifiés par le serveur).
export function TestReceiveAdmin() {
  const [d, setD] = useState<any>(null);
  const [err, setErr] = useState('');
  const load = () => api.testReceiveAdmin().then(setD).catch(e => setErr(api.errMsg(e)));
  useEffect(() => { load(); }, []);
  if (!d && !err) return null;
  if (!d || !d.enabled) return err ? <ErrorBox text={err} /> : null;
  const close = async () => {
    if (!window.confirm('Clôturer les tests de réception ?')) return;
    try { await api.testReceiveClose(); load(); } catch (e) { setErr(api.errMsg(e)); }
  };
  const stuck = d.rows.some((r: any) => ['reserved', 'created', 'submitted'].includes(r.status));
  const resolve = async () => {
    setErr('');
    try {
      const r = await api.testReceiveResolve();
      const n = (s: string) => (r.results || []).filter((x: any) => x.status === s).length;
      setErr(`Résultat : ${n('completed')} terminé(s), ${n('cancelled')} annulé(s), ${n('still_pending')} encore bloqué(s).`);
      load();
    } catch (e) { setErr(api.errMsg(e)); }
  };
  return (
    <div className="card form">
      <b>Test de réception (Testnet)</b>
      <span className="muted">{d.rows.length} / {d.max} places · {d.amount} Test-Pi par pionnier · {d.closed ? 'clôturé' : 'ouvert'}</span>
      {err && <ErrorBox text={err} />}
      {d.rows.map((r: any, i: number) => (
        <span key={i} className="muted">{new Date(r.created_at).toLocaleString('fr-FR')} · {r.username} · {r.status}{r.last_error ? ` (${r.last_error})` : ''}</span>
      ))}
      {stuck && <button className="gold sm" onClick={resolve}>Débloquer les paiements en attente</button>}
      {!d.closed && <button className="outline sm" onClick={close}>Clôturer les tests</button>}
    </div>
  );
}
