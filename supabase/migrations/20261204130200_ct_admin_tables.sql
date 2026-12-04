-- Control Tower staff tables. Captured from the live database on 2026-12-04.
--
-- Both tables have row level security enabled and no policies, and the API roles hold no
-- table privileges. Access is only through SECURITY DEFINER functions owned by postgres
-- (for example ct_is_admin and ct_attention_counts).
-- Live, anon, authenticated and service_role also hold only the REFERENCES, TRIGGER and
-- MAINTAIN privileges, which give no data access. They are revoked here.
--
-- Not captured: triggers, if any (none were requested from the live database).

create table if not exists public.ct_admins (
  id                 uuid primary key,
  email              text not null,
  display_name       text not null,
  role               text not null default 'SUPER',
  status             text not null default 'active',
  note               text,
  created_at         timestamptz not null default now(),
  created_by         uuid,
  last_login_at      timestamptz,
  updated_at         timestamptz not null default now(),
  notification_email text,
  notification_prefs jsonb default '{}'::jsonb,
  constraint ct_admins_role_check   check (role   in ('SUPER', 'ADMIN', 'READONLY', 'DEBUG')),
  constraint ct_admins_status_check check (status in ('active', 'suspended', 'revoked'))
);

create unique index if not exists ct_admins_email_uidx on public.ct_admins (lower(email));
create index        if not exists ct_admins_status_idx on public.ct_admins (status);

alter table public.ct_admins enable row level security;
revoke all on table public.ct_admins from public, anon, authenticated, service_role;

create table if not exists public.ct_attention_acks (
  kind     text not null,
  ref_id   uuid not null,
  acked_at timestamptz not null default now(),
  acked_by uuid default auth.uid(),
  primary key (kind, ref_id)
);

alter table public.ct_attention_acks enable row level security;
revoke all on table public.ct_attention_acks from public, anon, authenticated, service_role;