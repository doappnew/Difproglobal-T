import { db, json, verify } from './_lib';

// « Test de réception » : l'application envoie un petit montant de Test-Pi à un pionnier (paiement A2U).
// TESTNET UNIQUEMENT. La clé du portefeuille est lue uniquement dans la variable serveur WALLET_PRIVATE_SEED :
// jamais journalisée, renvoyée, stockée ni envoyée au navigateur. Le réseau et l'adresse Horizon sont fixés
// à Pi Testnet dans le code : aucun chemin vers Mainnet.
const PASSPHRASE = 'Pi Testnet';
const HORIZON = 'https://api.testnet.minepi.com';
const PI_API = 'https://api.minepi.com/v2';
const AMOUNT_CAP = 1;

export type Row = { id: string; pi_uid: string; amount: number; status: string; pi_payment_id: string | null; to_address: string | null; txid: string | null; created_at: string };
export type Store = {
  role(piUid: string): Promise<string | null>;
  profile(piUid: string): Promise<{ pi_uid: string; username: string } | null>;
  reserve(piUid: string, amount: number, max: number): Promise<{ code: 'ok'; row: Row } | { code: 'closed' | 'already' | 'full' }>;
  get(id: string): Promise<Row | null>;
  patch(id: string, fields: Record<string, unknown>): Promise<void>;
  mine(piUid: string): Promise<{ status: string; amount: number; txid: string | null; last_error: string | null } | null>;
  isClosed(): Promise<boolean>;
  taken(): Promise<number>;
  recoverable(): Promise<Row[]>;
  pending(): Promise<Row[]>;
  adminRows(): Promise<any[]>;
  close(by: string): Promise<void>;
  notify(piUid: string, title: string): Promise<void>;
};
export type PiApi = {
  createA2U(body: object): Promise<any>;
  complete(id: string, txid: string): Promise<any>;
  cancel(id: string): Promise<any>;
  incompleteServer(): Promise<any>;
  getPayment(id: string): Promise<any>;
};
export type Sender = (a: { to: string; amount: number; memo: string }) => Promise<string>;

class Fail extends Error { constructor(public status: number, public code: string) { super(code); } }

const MESSAGES: Record<string, string> = {
  user_not_found: 'Pi ne reconnaît pas ce compte pour un paiement de test. Reconnectez-vous dans Pi Browser, puis réessayez.',
  missing_scope: 'Autorisez l’accès à votre adresse de portefeuille quand Pi vous le demande, puis réessayez.',
  pi_unavailable: 'Le service Pi est momentanément indisponible. Réessayez dans quelques minutes.',
  wallet_empty: 'Le portefeuille de test de l’application est vide pour le moment. Réessayez plus tard.',
  send_failed: 'L’envoi du paiement de test a échoué. Réessayez plus tard.',
  network_mismatch: 'Pi n’a pas confirmé le réseau de test : l’envoi est refusé par sécurité.',
  already: 'Vous avez déjà reçu votre paiement de test.',
  full: 'Toutes les places du test de réception sont déjà prises.',
  closed: 'Le test de réception est clôturé.',
  not_found: 'Fonction indisponible.',
};
const fail = (status: number, code: string) => new Fail(status, code);

// Client minimal de l'API Pi (clé d'application, jamais exposée). Journalise seulement route, statut et code d'erreur Pi.
export function createPiApi(apiKey: string): PiApi {
  async function call(path: string, method: 'GET' | 'POST' = 'GET', body?: object) {
    const r = await fetch(PI_API + path, {
      method, signal: AbortSignal.timeout(15000),
      headers: { Authorization: `Key ${apiKey}`, 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
    });
    const data: any = await r.json().catch(() => null);
    if (!r.ok) {
      const route = path.replace(/\/payments\/[^/]+/, '/payments/{id}');
      const msg = String(data?.error_message || data?.message || '').replace(/[A-Za-z0-9_-]{24,}/g, '[id]').replace(/\s+/g, ' ').slice(0, 120);
      console.error(`testreceive: API Pi ${method} ${route} ${r.status} ${String(data?.error || '')} ${msg}`);
      const err: any = new Error('pi_api_error'); err.status = r.status; err.code = data?.error; throw err;
    }
    return data;
  }
  const enc = encodeURIComponent;
  return {
    createA2U: (body) => call('/payments', 'POST', body),
    complete: (id, txid) => call(`/payments/${enc(id)}/complete`, 'POST', { txid }),
    cancel: (id) => call(`/payments/${enc(id)}/cancel`, 'POST'),
    incompleteServer: () => call('/payments/incomplete_server_payments'),
    getPayment: (id) => call(`/payments/${enc(id)}`),
  };
}

// Envoi réel sur Pi Testnet (stellar-sdk). Les erreurs ne portent qu'un code court : jamais le message, le XDR ni la clé.
export function createStellarSender(seed: string): Sender {
  return async ({ to, amount, memo }) => {
    try {
      const { Horizon, Keypair, TransactionBuilder, Operation, Asset, Memo } = (await import('@stellar/stellar-sdk')) as any;
      const server = new Horizon.Server(HORIZON);
      const kp = Keypair.fromSecret(seed);
      console.log('test-receive wallet-public', kp.publicKey()); // adresse PUBLIQUE seulement (jamais la clé secrète)
      const account = await server.loadAccount(kp.publicKey());
      const fee = await server.fetchBaseFee();
      const tx = new TransactionBuilder(account, { fee: String(fee), networkPassphrase: PASSPHRASE, timebounds: await server.fetchTimebounds(180) })
        .addOperation(Operation.payment({ destination: to, asset: Asset.native(), amount: Number(amount).toFixed(7) }))
        .addMemo(Memo.text(String(memo).slice(0, 28)))
        .build();
      tx.sign(kp);
      const r = await server.submitTransaction(tx);
      return String(r.hash || r.id);
    } catch (e: any) {
      const st = e?.response?.status;
      const under = JSON.stringify(e?.response?.data?.extras?.result_codes || '').includes('underfunded');
      const err: any = new Error('send_failed'); err.code = st === 404 || under ? 'wallet_empty' : 'send_failed';
      throw err;
    }
  };
}

export function supabaseStore(sb: ReturnType<typeof db>): Store {
  const cols = 'id,pi_uid,amount,status,pi_payment_id,to_address,txid,created_at';
  const norm = (r: any): Row => ({ ...r, amount: Number(r.amount) });
  return {
    async role(piUid) { const { data } = await sb.from('profiles').select('role').eq('pi_uid', piUid).single(); return data?.role ?? null; },
    async profile(piUid) { const { data } = await sb.from('profiles').select('pi_uid,username').eq('pi_uid', piUid).single(); return data ?? null; },
    async reserve(piUid, amount, max) {
      const { data, error } = await sb.rpc('test_receive_reserve', { p_pi_uid: piUid, p_amount: amount, p_max: max });
      if (error || !data) throw fail(503, 'pi_unavailable');
      if (data.code !== 'ok') return { code: data.code };
      const { data: row } = await sb.from('test_receive').select(cols).eq('id', data.id).single();
      if (!row) throw fail(503, 'pi_unavailable');
      return { code: 'ok', row: norm(row) };
    },
    async get(id) { const { data } = await sb.from('test_receive').select(cols).eq('id', id).single(); return data ? norm(data) : null; },
    async patch(id, fields) { await sb.from('test_receive').update({ ...fields, updated_at: new Date().toISOString() }).eq('id', id); },
    async mine(piUid) {
      const { data } = await sb.from('test_receive').select('status,amount,txid,last_error').eq('pi_uid', piUid).order('created_at', { ascending: false }).limit(1);
      const r = data?.[0]; return r ? { ...r, amount: Number(r.amount) } : null;
    },
    async isClosed() { const { data } = await sb.from('test_receive_settings').select('closed').eq('id', 1).single(); return !!data?.closed; },
    async taken() { const { count } = await sb.from('test_receive').select('id', { count: 'exact', head: true }).neq('status', 'failed'); return count || 0; },
    async recoverable() {
      const since = new Date(Date.now() - 24 * 3600_000).toISOString();
      const { data } = await sb.from('test_receive').select(cols).in('status', ['reserved', 'created', 'submitted']).gt('updated_at', since).order('created_at').limit(10);
      return (data || []).map(norm);
    },
    async pending() {
      const { data } = await sb.from('test_receive').select(cols).in('status', ['reserved', 'created', 'submitted']).order('created_at').limit(20);
      return (data || []).map(norm);
    },
    async adminRows() {
      const { data } = await sb.from('test_receive').select('created_at,amount,status,txid,last_error,profiles(username)').order('created_at');
      return (data || []).map((r: any) => ({ created_at: r.created_at, amount: Number(r.amount), status: r.status, txid: r.txid, last_error: r.last_error, username: r.profiles?.username || '' }));
    },
    async close(by) { await sb.from('test_receive_settings').update({ closed: true, closed_at: new Date().toISOString(), closed_by: by }).eq('id', 1).eq('closed', false); },
    async notify(piUid, title) { await sb.from('notifications').insert({ pi_uid: piUid, title }); },
  };
}

export function createTestReceive(deps: { store: Store; pi: PiApi | null; send: Sender | null; env: Record<string, string | undefined>; log?: (s: string) => void }) {
  const { store, pi, send, env } = deps;
  const out = deps.log || ((s: string) => console.log(s));
  const enabled = env.TEST_RECEIVE_ENABLED === '1' && !!env.PI_API_KEY && !!env.WALLET_PRIVATE_SEED && !!pi && !!send;
  const MAX = Math.max(1, parseInt(env.TEST_RECEIVE_MAX || '', 10) || 5);
  const rawAmt = Number(env.TEST_RECEIVE_AMOUNT);
  const AMOUNT = Math.min(AMOUNT_CAP, rawAmt > 0 ? rawAmt : 0.1); // décidé par le serveur, plafonné à 1 quelle que soit la variable
  const log = (step: string, status: string, code?: unknown) => out(`test-receive ${step} ${status} ${code || '-'}`);

  // Un seul service (une instance) : des files en mémoire sérialisent les sections critiques.
  const chain = (box: { p: Promise<unknown> }) => <T>(fn: () => Promise<T>): Promise<T> => { const run = box.p.then(fn, fn); box.p = run.catch(() => {}); return run; };
  const withA2U = chain({ p: Promise.resolve() });

  async function createPiPayment(piUid: string, rowId: string) {
    try {
      const p = await pi!.createA2U({ payment: { amount: AMOUNT, memo: 'Test de reception Testnet', metadata: { kind: 'test-receive', rid: rowId }, uid: piUid } });
      log('create', 'ok'); return p;
    } catch (e: any) { log('create', 'error', e?.code || e?.status); throw e; }
  }
  async function finishAtPi(identifier: string, txid: string) {
    try { await pi!.complete(identifier, txid); log('complete', 'ok'); return true; }
    catch (e: any) {
      log('complete', 'error', e?.code || e?.status);
      // Diagnostic : adresses publiques et état de vérification vu par Pi (aucun secret).
      try { const g: any = await pi!.getPayment(identifier); out(`test-receive diag from=${g?.from_address || '-'} to=${g?.to_address || '-'} verified=${g?.transaction?.verified} cancelled=${g?.status?.cancelled}`); } catch { /* ignoré */ }
      try { await pi!.complete(identifier, txid); log('complete-retry', 'ok'); return true; }
      catch (e2: any) { log('complete-retry', 'error', e2?.code || e2?.status); return false; }
    }
  }
  const cancelAtPi = async (identifier?: string | null) => {
    if (!identifier) return;
    try { await pi!.cancel(identifier); log('cancel', 'ok'); } catch (e: any) { log('cancel', 'error', e?.code || e?.status); }
  };
  const failRow = (id: string, code: string) => store.patch(id, { status: 'failed', last_error: String(code || 'failed').slice(0, 40) });

  // Séquence A2U pour une ligne réservée (toujours sous le verrou « un A2U à la fois »).
  async function sequence(row: Row): Promise<'completed' | 'submitted'> {
    let identifier = row.pi_payment_id; let to = row.to_address;
    if (!identifier) {
      let p: any;
      try { p = await createPiPayment(row.pi_uid, row.id); }
      catch (e: any) {
        const known = e?.code === 'user_not_found' || e?.code === 'missing_scope' ? e.code : null;
        await failRow(row.id, known || 'pi_unavailable'); // la place est libérée : nouvel essai possible
        throw fail(known ? 409 : 502, known || 'pi_unavailable');
      }
      identifier = p?.identifier;
      if (!identifier) { await failRow(row.id, 'pi_unavailable'); throw fail(502, 'pi_unavailable'); }
      if (p.network !== PASSPHRASE) { // on n'envoie jamais si Pi ne dit pas « Pi Testnet »
        await cancelAtPi(identifier); await failRow(row.id, 'network_mismatch'); log('network', 'refused');
        throw fail(409, 'network_mismatch');
      }
      to = p.to_address || p.transaction?.to_address || to;
      if (!to) { await cancelAtPi(identifier); await failRow(row.id, 'no_destination'); throw fail(502, 'pi_unavailable'); }
      await store.patch(row.id, { status: 'created', pi_payment_id: identifier, to_address: to });
    }
    let txid = row.txid;
    if (!txid) {
      try { txid = await send!({ to: to!, amount: Number(row.amount), memo: identifier }); log('send', 'ok'); }
      catch (e: any) {
        const code = e?.code === 'wallet_empty' ? 'wallet_empty' : 'send_failed';
        log('send', 'error', code);
        await cancelAtPi(identifier); await failRow(row.id, code);
        throw fail(code === 'wallet_empty' ? 503 : 502, code);
      }
      await store.patch(row.id, { status: 'submitted', txid });
    }
    if (await finishAtPi(identifier, txid!)) {
      const now = new Date().toISOString();
      await store.patch(row.id, { status: 'completed', completed_at: now });
      await store.notify(row.pi_uid, `Test de réception : vous avez reçu ${row.amount} Test-Pi. Merci !`).catch(() => {});
      return 'completed';
    }
    return 'submitted'; // envoyé mais pas encore finalisé : la reprise le terminera
  }

  // Reprise des lignes restées « reserved / created / submitted » (moins de 24 h). Ne crée jamais un second paiement pour un compte.
  let recovering = false;
  async function recover() {
    if (!enabled || recovering) return; recovering = true;
    try {
      for (const r of await store.recoverable()) {
        await withA2U(async () => {
          const fresh = await store.get(r.id);
          if (!fresh || !['reserved', 'created', 'submitted'].includes(fresh.status)) return;
          try {
            if (fresh.status === 'reserved' && !fresh.pi_payment_id) {
              // le processus a pu s'arrêter juste après la création chez Pi : on regarde d'abord les paiements serveur incomplets
              const inc = await pi!.incompleteServer().catch(() => null);
              const list = inc?.incomplete_server_payments || inc || [];
              const hit = Array.isArray(list) ? list.find((x: any) => x?.metadata?.rid === fresh.id) : null;
              if (hit?.identifier && hit.network === PASSPHRASE && (hit.to_address || fresh.to_address)) {
                const to = hit.to_address || fresh.to_address;
                await store.patch(fresh.id, { status: 'created', pi_payment_id: hit.identifier, to_address: to });
                fresh.pi_payment_id = hit.identifier; fresh.to_address = to; fresh.status = 'created';
              } else if (Date.now() - new Date(fresh.created_at).getTime() > 10 * 60_000) { await failRow(fresh.id, 'abandoned'); return; }
              else return;
            }
            await sequence(fresh);
          } catch (e: any) { log('recover', 'error', e?.code || e?.status || e?.message || 'x'); }
        });
      }
    } catch { /* nouvel essai à la prochaine lecture */ } finally { recovering = false; }
  }

  async function stateOf(piUid: string) {
    const mine = await store.mine(piUid);
    if (mine && mine.status !== 'failed') return { state: mine.status === 'completed' ? 'received' : 'pending', amount: mine.amount, txid: mine.txid };
    if (await store.isClosed()) return { state: 'closed' };
    if ((await store.taken()) >= MAX) return { state: 'full' };
    return { state: 'available', amount: AMOUNT, last_error: mine?.last_error || null };
  }

  const handler = async (e: any) => {
    const uid = verify(e.headers?.authorization || e.headers?.Authorization);
    if (!uid) return json(401, { error: 'Connexion requise' });
    try {
      if (e.httpMethod === 'GET') {
        if (!enabled) return json(200, { enabled: false, state: 'disabled' });
        await recover();
        return json(200, { enabled: true, ...(await stateOf(uid)), max: MAX });
      }
      if (e.httpMethod !== 'POST') return json(405, { error: 'Méthode non autorisée' });
      let b: any;
      try { b = JSON.parse(e.body || '{}'); } catch { return json(400, { error: 'Données invalides' }); }

      if (b.action === 'claim') {
        if (!enabled) throw fail(404, 'not_found');
        // 1. le compte Pi vient de la base (compte connecté), jamais du navigateur
        const user = await store.profile(uid);
        if (!user) return json(401, { error: 'Connexion requise' });
        // 2. réservation : une transaction, verrou côté base
        const res = await store.reserve(user.pi_uid, AMOUNT, MAX);
        if (res.code !== 'ok') throw fail(409, res.code);
        // 3-8. un A2U à la fois
        const status = await withA2U(() => sequence(res.row));
        return json(200, { ok: true, status, amount: AMOUNT });
      }
      if (b.action === 'admin' || b.action === 'close' || b.action === 'resolve') {
        if ((await store.role(uid)) !== 'admin') return json(403, { error: 'Accès réservé aux administrateurs' });
        if (b.action === 'resolve') {
          // Débloque les paiements restés ouverts : on tente de les terminer, sinon de les annuler chez Pi (la place est alors libérée).
          if (!enabled) throw fail(404, 'not_found');
          const results: { status: string }[] = [];
          for (const r of await store.pending()) {
            results.push(await withA2U(async () => {
              if (r.pi_payment_id && r.txid && await finishAtPi(r.pi_payment_id, r.txid)) {
                await store.patch(r.id, { status: 'completed', completed_at: new Date().toISOString() });
                await store.notify(r.pi_uid, `Test de réception : vous avez reçu ${r.amount} Test-Pi. Merci !`).catch(() => {});
                return { status: 'completed' };
              }
              if (r.pi_payment_id) {
                try { await pi!.cancel(r.pi_payment_id); log('resolve-cancel', 'ok'); }
                catch (e: any) {
                  log('resolve-cancel', 'error', e?.code || e?.status);
                  // Dernier recours : renvoyer depuis le portefeuille actuel (même mémo), puis terminer le paiement.
                  if (r.to_address) {
                    try {
                      const txid = await send!({ to: r.to_address, amount: Number(r.amount), memo: r.pi_payment_id });
                      log('resolve-resend', 'ok');
                      await store.patch(r.id, { txid });
                      if (await finishAtPi(r.pi_payment_id, txid)) {
                        await store.patch(r.id, { status: 'completed', completed_at: new Date().toISOString() });
                        await store.notify(r.pi_uid, `Test de réception : vous avez reçu ${r.amount} Test-Pi. Merci !`).catch(() => {});
                        return { status: 'completed' };
                      }
                    } catch (e2: any) { log('resolve-resend', 'error', e2?.code || e2?.status); }
                  }
                  return { status: 'still_pending' };
                }
              }
              await failRow(r.id, 'cancelled_by_admin');
              return { status: 'cancelled' };
            }));
          }
          return json(200, { ok: true, results });
        }
        if (b.action === 'close') { const me = await store.profile(uid); await store.close(me?.username || uid); return json(200, { ok: true }); }
        return json(200, { enabled, max: MAX, amount: AMOUNT, closed: await store.isClosed(), rows: await store.adminRows() });
      }
      return json(400, { error: 'Action inconnue' });
    } catch (err: any) {
      if (err instanceof Fail) return json(err.status, { error: MESSAGES[err.code] || 'Opération impossible', code: err.code });
      console.error('testreceive:', err instanceof Error ? err.message : 'erreur');
      return json(500, { error: 'Erreur serveur' });
    }
  };
  return { handler, recover, enabled, MAX, AMOUNT };
}

// Une seule instance partagée : les files « un A2U à la fois » et la reprise doivent survivre d'une requête à l'autre.
let instance: ReturnType<typeof createTestReceive> | null = null;
export const handler = (e: any) => {
  if (!instance) {
    const env = process.env;
    const on = env.TEST_RECEIVE_ENABLED === '1' && !!env.PI_API_KEY && !!env.WALLET_PRIVATE_SEED;
    instance = createTestReceive({
      store: supabaseStore(db()), env,
      pi: on ? createPiApi(env.PI_API_KEY!) : null,
      send: on ? createStellarSender(env.WALLET_PRIVATE_SEED!) : null,
    });
  }
  return instance.handler(e);
};
