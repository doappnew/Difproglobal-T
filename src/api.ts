const BASE = '/api';
const mem: Record<string, string> = {};
// La session est gardée sur l'appareil (localStorage) pour rester connecté quand on ferme et rouvre l'application ;
// repli sur sessionStorage puis sur la mémoire si le navigateur refuse le stockage.
export const storage = {
  get(k: string): string | null {
    try { const v = localStorage.getItem(k); if (v !== null) return v; } catch { /* stockage indisponible */ }
    try { const v = sessionStorage.getItem(k); if (v !== null) return v; } catch { /* stockage indisponible */ }
    return mem[k] ?? null;
  },
  set(k: string, v: string) {
    mem[k] = v;
    try { localStorage.setItem(k, v); return; } catch { /* stockage indisponible */ }
    try { sessionStorage.setItem(k, v); } catch { /* mémoire seulement */ }
  },
  del(k: string) {
    delete mem[k];
    try { localStorage.removeItem(k); } catch { /* ignoré */ }
    try { sessionStorage.removeItem(k); } catch { /* ignoré */ }
  },
};
// Date d'expiration lue dans le jeton de session (la vérification réelle reste faite par le serveur).
const expired = (t: string) => {
  try { const p = JSON.parse(atob(t.split('.')[0].replace(/-/g, '+').replace(/_/g, '/'))); return !(p.exp > Date.now() / 1000); }
  catch { return true; }
};
let token: string | null = storage.get('dpg_token');
if (token && expired(token)) { ['dpg_token', 'dpg_user', 'dpg_role'].forEach(k => storage.del(k)); token = null; }
export const storedUser = () => storage.get('dpg_user');
export const storedRole = () => storage.get('dpg_role') || 'user';
export const errMsg = (x: unknown) => (x instanceof Error ? x.message : 'Une erreur est survenue');

export const setSession = (t: string | null, u?: string, role?: string) => {
  token = t;
  if (t) { storage.set('dpg_token', t); storage.set('dpg_user', u || ''); storage.set('dpg_role', role || 'user'); }
  else { storage.del('dpg_token'); storage.del('dpg_user'); storage.del('dpg_role'); }
};

async function call(path: string, init: RequestInit = {}) {
  const r = await fetch(BASE + path, { ...init, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) } });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) {
    // Session refusée par le serveur (expirée) : on l'efface pour que l'écran demande de se reconnecter.
    if (r.status === 401 && token) { setSession(null); window.dispatchEvent(new Event('dpg:logout')); }
    throw new Error(d.error || 'Erreur réseau');
  }
  return d;
}
export const login = (accessToken: string) => call('/auth', { method: 'POST', body: JSON.stringify({ accessToken }) });
export const catalog = () => call('/catalog');
export const order = (serviceId: string) => call('/requests', { method: 'POST', body: JSON.stringify({ serviceId }) });
export const listRequests = () => call('/requests');
export const createRequest = (b: object) => call('/requests', { method: 'POST', body: JSON.stringify(b) });
export const listNotifications = () => call('/notifications');
export const markRead = (id: string) => call('/notifications', { method: 'POST', body: JSON.stringify({ id }) });
export const adminList = () => call('/admin');
export const adminSetAmount = (reference: string, amount: number) => call('/admin', { method: 'POST', body: JSON.stringify({ reference, amount }) });
export const payment = (action: 'approve' | 'complete' | 'cancel' | 'incomplete', paymentId: string) => call('/payments', { method: 'POST', body: JSON.stringify({ action, paymentId }) });
export const refuseQuote = (reference: string) => call('/requests', { method: 'POST', body: JSON.stringify({ action: 'refuse', reference }) });
export const adminQuote = (reference: string, amount: number, details: string) => call('/admin', { method: 'POST', body: JSON.stringify({ action: 'quote', reference, amount, details }) });
export const adminSchedule = (reference: string, date: string, note: string) => call('/admin', { method: 'POST', body: JSON.stringify({ action: 'schedule', reference, date, note }) });
export const adminSetFee = (amount: number, service?: string) => call('/admin', { method: 'POST', body: JSON.stringify({ action: 'fee', amount, ...(service ? { service } : {}) }) });
export const adminSetStatus = (reference: string, status: string) => call('/admin', { method: 'POST', body: JSON.stringify({ reference, status }) });
// Test de réception Testnet (paiement de l'application vers le pionnier)
export const testReceiveState = () => call('/testreceive');
export const testReceiveClaim = () => call('/testreceive', { method: 'POST', body: JSON.stringify({ action: 'claim' }) });
export const testReceiveAdmin = () => call('/testreceive', { method: 'POST', body: JSON.stringify({ action: 'admin' }) });
export const testReceiveClose = () => call('/testreceive', { method: 'POST', body: JSON.stringify({ action: 'close' }) });
export const testReceiveResolve = () => call('/testreceive', { method: 'POST', body: JSON.stringify({ action: 'resolve' }) });
