-- « Test de réception » Testnet (paiement application -> pionnier, A2U). À exécuter UNE fois dans Supabase > SQL Editor.
-- Réservé à Testnet : ne pas utiliser sur une application Mainnet.
create table if not exists test_receive (
  id uuid primary key default gen_random_uuid(),
  pi_uid text not null references profiles(pi_uid),
  amount numeric(14,7) not null check (amount > 0 and amount <= 1),
  status text not null default 'reserved' check (status in ('reserved','created','submitted','completed','failed')),
  pi_payment_id text unique,
  to_address text,
  txid text,
  last_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  completed_at timestamptz
);
-- Un seul paiement de test par compte (un échec libère la place).
create unique index if not exists test_receive_one_per_user on test_receive (pi_uid) where status <> 'failed';
create table if not exists test_receive_settings (
  id int primary key default 1 check (id = 1),
  closed boolean not null default false, closed_at timestamptz, closed_by text);
insert into test_receive_settings (id) values (1) on conflict do nothing;
alter table test_receive enable row level security;
alter table test_receive_settings enable row level security;
-- Aucune politique : seul le backend (clé service) lit et écrit.

-- Réservation d'une place en une seule transaction, avec verrou : jamais plus de N places, jamais deux par compte.
create or replace function test_receive_reserve(p_pi_uid text, p_amount numeric, p_max int)
returns jsonb language plpgsql security definer set search_path = public as $$
declare r test_receive;
begin
  perform pg_advisory_xact_lock(7101);
  if coalesce((select closed from test_receive_settings where id = 1), false) then return jsonb_build_object('code','closed'); end if;
  if exists (select 1 from test_receive where pi_uid = p_pi_uid and status <> 'failed') then return jsonb_build_object('code','already'); end if;
  if (select count(*) from test_receive where status <> 'failed') >= p_max then return jsonb_build_object('code','full'); end if;
  insert into test_receive (pi_uid, amount) values (p_pi_uid, p_amount) returning * into r;
  return jsonb_build_object('code','ok','id', r.id);
end $$;
revoke all on function test_receive_reserve(text, numeric, int) from public, anon, authenticated;
grant execute on function test_receive_reserve(text, numeric, int) to service_role;
