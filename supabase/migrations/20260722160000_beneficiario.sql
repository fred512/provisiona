-- F2: beneficiário/favorecido do lançamento (coluna Favorecido do extrato).
-- Habilita análise "por beneficiário" exata, filtro exato e detecção de
-- transferência (favorecido = próprio nome → apenas_movimentacao).
alter table public.lancamentos add column if not exists beneficiario text;
