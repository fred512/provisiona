-- Transações itemizadas das faturas de cartão (relatório analítico). Escrita
-- pela Edge Function (service_role); lida pelo app via RLS. Substituída em bloco
-- por (user_id, template_id, period) a cada parse → idempotente.
create table if not exists public.card_transactions (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references auth.users(id) on delete cascade,
  template_id uuid references public.recurring_templates(id) on delete cascade,
  period      text not null,
  tx_date     date not null,
  description text not null,
  amount      numeric(12,2) not null,
  category    text not null,
  source      text not null check (source in ('nubank_csv','bradesco_pdf')),
  created_at  timestamptz not null default now()
);

alter table public.card_transactions enable row level security;

do $$ begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'card_transactions'
      and policyname = 'own card_transactions - select'
  ) then
    create policy "own card_transactions - select"
      on public.card_transactions for select using (auth.uid() = user_id);
  end if;
end $$;

create index if not exists card_tx_idx
  on public.card_transactions (user_id, period, category);

-- Marca quais modelos são fatura de cartão (excluídos do total por categoria e
-- substituídos pelas transações itemizadas no relatório).
alter table public.recurring_templates
  add column if not exists is_card boolean not null default false;
