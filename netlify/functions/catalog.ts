import { db, json, getFees } from './_lib';

// Prix publics des services et frais de demande de devis (lecture seule). Le serveur relit toujours les montants en base au moment du paiement.
export const handler = async (e: any) => {
  if (e.httpMethod !== 'GET') return json(405, { error: 'Méthode non autorisée' });
  const sb = db();
  const { data, error } = await sb.from('service_prices').select('service_id,price_pi,is_test');
  return error ? json(500, { error: 'Lecture impossible' }) : json(200, { prices: data, ...(await getFees(sb).then(f => ({ quote_fee_pi: f.general, quote_fees: f.perService }))) });
};
