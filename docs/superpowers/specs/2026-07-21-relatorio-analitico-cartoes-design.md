# Relatório analítico de despesas — itemização de faturas de cartão

Data: 2026-07-21

## Objetivo

Hoje o Relatório (aba "Análise de gastos") soma `bill.amount` por categoria
([src/app.vue](../../../src/app.vue) `byCategory`). Faturas de cartão entram como
um valor único e mal categorizado (ex.: "Cartão Nubank R$3.500" em "Moradia"),
o que distorce o relatório.

Meta: relatório que reflete **gasto real** = despesas avulsas da lista **mais** as
transações itemizadas das faturas de cartão, **menos** o valor cheio (lump) das
faturas — sem contar dobrado.

## Fontes de dados (reais do usuário)

Dois cartões, dois formatos distintos, ambos anexos de e-mail no Gmail
(`fredborges512@gmail.com`), baixados pela Edge Function (tem o refresh token):

- **Amazon Card (Bradesco)**: fatura em **PDF** com camada de texto. Um e-mail
  ("Fatura Amazon Card") = boleto + transações na mesma página. Transações no
  formato `DD/MM  Descrição  Valor`, crédito/pagamento com `-` no fim
  (`547,75 -`). Seção "Nacionais em Reais (R$)".
- **Nubank**: o PDF do e-mail de boleto é **só o boleto** (sem itens). Os itens
  vêm de **outro** e-mail — "Extrato da fatura do Cartão Nubank" — com **CSV**
  anexo. Mesmo período, e-mail separado.

Aberto (resolver na implementação): layout exato de colunas do CSV Nubank e uma
fatura Bradesco completa (pra cobrir tarifas/juros/parcelas além do trecho já
visto). Como não há ferramenta de download de anexo fora da Edge Function, obter
amostras reais (usuário fornece o CSV e um PDF completo, ou log de debug da
função) é pré-requisito dos parsers.

## Modelo de dados

Nova tabela `card_transactions` (migration em `supabase/migrations/`):

```sql
create table public.card_transactions (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references auth.users(id) on delete cascade,
  template_id uuid references recurring_templates(id) on delete cascade,
  period      text not null,            -- 'YYYY-MM' da fatura (mês do vencimento)
  tx_date     date not null,
  description text not null,
  amount      numeric(12,2) not null,   -- positivo; despesa
  category    text not null,            -- regra; default 'Compras'
  source      text not null,            -- 'nubank_csv' | 'bradesco_pdf'
  created_at  timestamptz not null default now()
);
alter table public.card_transactions enable row level security;
-- policy SELECT: user_id = auth.uid()  (app lê as próprias; função escreve via service_role)
create index card_tx_idx on public.card_transactions (user_id, period, category);
```

Flag nova em `recurring_templates`: `is_card boolean not null default false`.
Nubank e Amazon = true (via UPDATE na mesma migration, ou toggle na UI).

## Extração (Edge Function `sync-boletos`)

Reusa Gmail + orçamento + dedup por mensagem já existentes. Para cada template
com `is_card = true`, além de ler o boleto (total/vencimento, como hoje), roda a
etapa "itemizar":

- **bradesco_pdf**: parseia a seção de transações do PDF da fatura (já baixado
  pra ler o boleto). Regex por linha `DD/MM  desc  valor`; ignora crédito/negativo
  e linhas de total ("Próxima fatura", "Demais faturas", limites).
- **nubank_csv**: busca adicional pelo e-mail do extrato (CSV), baixa o anexo
  `text/csv`, parseia linhas. `walkParts` passa a coletar `text/csv` além de PDF.

Parsers **específicos por emissor** (não genérico). Trocar de banco = novo parser.

### Idempotência (chave do "como armazenar")

A fatura de um período é a fonte da verdade. A cada parse completo, **substitui
em bloco** por `(user_id, template_id, period)`:

```
delete from card_transactions where user_id=? and template_id=? and period=?;
insert (todas as transações parseadas do período);
```

Reler não duplica; fatura corrigida se atualiza. Sem chave de dedup por linha
(que quebraria com 2 compras idênticas no mesmo dia). Só substitui quando o parse
do período foi **completo** (fatura cabe no orçamento) — parse parcial não apaga.

## Categorização

Regras palavra-chave (config no código da função) mapeiam `descrição → categoria`,
com balde padrão `Compras`. Efeito prático:

- **Amazon**: quase tudo é "AMAZON..." → `Compras`; `Kindle`/`Prime` → `Assinaturas`.
- **Nubank**: lojistas variados → categorias (`DROGARIA/FARMACIA`→Saúde,
  `POSTO`→Transporte, mercado→Alimentação, ...); resto → `Compras`.

Ruleset simples e extensível; sem categorização por IA, sem ajuste manual (fora
de escopo neste ciclo).

## Relatório (agregação no cliente)

Para o mês X selecionado:

- `soma(bills do mês X onde template NÃO é cartão) por categoria`
- `+ soma(card_transactions where period = X) por categoria`
- junta os dois mapas → `byCategory` analítico.

O bill da fatura do cartão **continua** na lista "O que pagar" (usuário paga o
boleto), mas é **excluído** do total por categoria do relatório (identificado via
`is_card` do template). Resolve "menos as faturas de cartões" sem sumir com o
compromisso de pagamento.

App lê `card_transactions` via novo fetch/composable (padrão de
[src/composables/useBills.js](../../../src/composables/useBills.js)).

## Fora de escopo (YAGNI)

- Parser genérico multi-emissor.
- Categorização por IA / ML.
- Reclassificação manual de transação na UI.
- Conciliação exata do total da fatura (parcelas futuras, saldo anterior).
- WhatsApp / outros canais.

## Critérios de sucesso

1. Após "Buscar boletos", `card_transactions` populada pros períodos das faturas
   Nubank e Amazon disponíveis, sem duplicação em re-execuções.
2. Relatório do mês mostra categorias reais (Compras, Assinaturas, Saúde...) em
   vez do lump da fatura; faturas de cartão não contam dobrado.
3. Lista "O que pagar" inalterada (boletos das faturas seguem pagáveis).
4. Pagamentos/créditos e linhas de total não viram despesa.
