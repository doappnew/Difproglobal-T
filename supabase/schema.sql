-- À exécuter dans Supabase > SQL Editor. L'accès se fait uniquement via le backend (clé service).
create table if not exists profiles(
  pi_uid text primary key, username text not null,
  role text not null default 'user' check (role in ('user','provider','admin')),
  created_at timestamptz not null default now());
create table if not exists requests(
  id uuid primary key default gen_random_uuid(), reference text unique not null,
  pi_uid text not null references profiles(pi_uid),
  service text not null, description text not null, location text, budget text,
  status text not null default 'received' check (status in ('received','in_review','quote_sent','accepted','done','refused')),
  created_at timestamptz not null default now());
create table if not exists notifications(
  id uuid primary key default gen_random_uuid(), pi_uid text not null references profiles(pi_uid),
  title text not null, read boolean not null default false, created_at timestamptz not null default now());
alter table profiles enable row level security;
alter table requests enable row level security;
alter table notifications enable row level security;
-- Aucune politique : seul le backend (clé service) lit et écrit. Le navigateur n'a aucun accès direct.

-- Paiements Pi (migration « paiements_pi »)
alter table requests add column if not exists amount_pi numeric(20,7) check (amount_pi is null or amount_pi > 0),
  add column if not exists payment_status text not null default 'none' check (payment_status in ('none','pending','paid')),
  add column if not exists paid_at timestamptz;
create table if not exists payments(
  payment_id text primary key, reference text not null references requests(reference),
  pi_uid text not null references profiles(pi_uid), amount numeric(20,7) not null,
  status text not null default 'approved' check (status in ('approved','completed','cancelled')),
  txid text, created_at timestamptz not null default now(), updated_at timestamptz not null default now());
alter table payments enable row level security;

-- Journal des actions d'administration
create table if not exists admin_logs(
  id uuid primary key default gen_random_uuid(), admin_uid text not null,
  action text not null, target text, created_at timestamptz not null default now());
alter table admin_logs enable row level security;
-- Premier administrateur : à faire UNE FOIS dans le SQL Editor, après votre première connexion Pi :
--   update profiles set role = 'admin' where lower(username) = lower('VOTRE_NOM_PI');

-- Prix des services en π (migration « prix_services_test ») : valeurs de TEST, à remplacer par les tarifs réels.
create table if not exists service_prices(
  service_id text primary key, service_name text not null,
  price_pi numeric(20,7) not null check (price_pi > 0), is_test boolean not null default true,
  updated_at timestamptz not null default now());
alter table service_prices enable row level security;

-- Mécanisme de devis (frais de demande, devis détaillé, programmation) : voir aussi migration-devis.sql
alter table requests
  add column if not exists quote_details text,
  add column if not exists quote_sent_at timestamptz,
  add column if not exists fee_pi numeric(20,7) check (fee_pi is null or fee_pi > 0),
  add column if not exists fee_status text not null default 'none' check (fee_status in ('none','pending','paid')),
  add column if not exists fee_paid_at timestamptz,
  add column if not exists scheduled_for date,
  add column if not exists schedule_note text;
alter table requests drop constraint if exists requests_status_check;
alter table requests add constraint requests_status_check
  check (status in ('received','in_review','quote_sent','accepted','scheduled','done','refused'));
alter table payments add column if not exists kind text not null default 'service' check (kind in ('fee','service'));
-- Réglages (ex. frais de demande de devis en π). Aucune valeur par défaut : sans réglage, la demande est gratuite.
create table if not exists app_settings(
  key text primary key, value text not null, updated_at timestamptz not null default now());
alter table app_settings enable row level security;
