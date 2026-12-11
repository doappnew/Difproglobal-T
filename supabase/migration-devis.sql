-- Mécanisme de devis : frais de demande, devis détaillé, acceptation par paiement, programmation.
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
