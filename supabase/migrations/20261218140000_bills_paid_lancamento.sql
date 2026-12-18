-- Débito do extrato que quitou a conta (hash do lançamento; o id muda quando o extrato é relido).
alter table public.bills add column if not exists paid_lancamento_hash text;
create index if not exists bills_paid_lancamento_hash_idx on public.bills (user_id, paid_lancamento_hash) where paid_lancamento_hash is not null;
