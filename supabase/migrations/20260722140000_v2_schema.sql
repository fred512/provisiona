-- Provisiona v2 — schema de ingestão por encaminhamento (substitui templates→ocorrências).
-- Aditivo: as tabelas v1 (bills, recurring_templates, card_transactions) ficam intactas.

create table if not exists public.contas (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  nome text not null, tipo text not null check (tipo in ('corrente','cartao')),
  created_at timestamptz not null default now()
);

create table if not exists public.categorias (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  nome text not null, cor text, ordem int not null default 0
);

create table if not exists public.regras_categoria (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  padrao text not null,
  categoria_id uuid not null references public.categorias(id) on delete cascade,
  ordem int not null default 0
);

create table if not exists public.origens (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  nome text not null,
  remetente text, assunto_contem text, anexo text,
  tipo text not null check (tipo in ('boleto','fatura_cartao','extrato_conta','outro')),
  parser text not null,
  conta_id uuid references public.contas(id) on delete set null,
  categoria_default uuid references public.categorias(id) on delete set null,
  natureza_default text,
  ativo boolean not null default true
);

create table if not exists public.lancamentos (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  origem_id uuid references public.origens(id) on delete set null,
  conta_id uuid references public.contas(id) on delete set null,
  kind text not null check (kind in ('pagamento','detalhe')),
  sentido text not null check (sentido in ('entrada','saida')),
  natureza text not null check (natureza in ('despesa','receita','apenas_pagamento','apenas_movimentacao')),
  valor numeric(12,2) not null,
  data date not null,
  vencimento date,
  status text check (status in ('pendente','agendado','pago')),
  linha_digitavel text, pix_copia_cola text,
  descricao text not null,
  categoria_id uuid references public.categorias(id) on delete set null,
  categoria_travada boolean not null default false,
  periodo text not null,
  pagamento_id uuid references public.lancamentos(id) on delete set null,
  conciliado_com uuid references public.lancamentos(id) on delete set null,
  hash text,
  created_at timestamptz not null default now()
);

create unique index if not exists lanc_boleto_uniq on public.lancamentos (user_id, linha_digitavel) where linha_digitavel is not null;
create unique index if not exists lanc_hash_uniq on public.lancamentos (hash) where hash is not null;
create index if not exists lanc_report_idx on public.lancamentos (user_id, periodo, natureza);

alter table public.contas enable row level security;
alter table public.categorias enable row level security;
alter table public.regras_categoria enable row level security;
alter table public.origens enable row level security;
alter table public.lancamentos enable row level security;

do $$
declare t text;
begin
  foreach t in array array['contas','categorias','regras_categoria','origens','lancamentos'] loop
    if not exists (select 1 from pg_policies where schemaname='public' and tablename=t and policyname='own_all') then
      execute format('create policy own_all on public.%I for all using (auth.uid() = user_id) with check (auth.uid() = user_id)', t);
    end if;
  end loop;
end $$;
