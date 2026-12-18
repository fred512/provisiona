# Relatório Analítico de Cartões — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Itemizar as faturas de cartão (Nubank via CSV, Amazon/Bradesco via PDF) numa tabela `card_transactions` e fazer o Relatório mostrar gasto real por categoria em vez do valor cheio da fatura.

**Architecture:** A Edge Function `sync-boletos` ganha uma etapa "itemizar" para templates marcados `is_card`: parsers puros (por emissor) extraem transações, gravadas com substituição em bloco por período (idempotente). O app soma `bills` não-cartão + `card_transactions` por categoria.

**Tech Stack:** Supabase (Postgres + Edge Functions em Deno), `unpdf` (extração de texto de PDF, já usado), Nuxt 4 / Vue 3 / Quasar (frontend), Deno test (unit test das funções puras).

## Global Constraints

- Frontend camelCase ↔ banco snake_case; mapeadores em composables (padrão de [src/composables/useBills.js](../../../src/composables/useBills.js)).
- Nunca usar `service_role` no frontend; app lê via RLS (`auth.uid()`). Edge Function escreve via `service_role`.
- Migrations aplicadas via `npx supabase db query --linked -f <arquivo>` (histórico remoto diverge; `db push` daria conflito). DDL com `DROP` é bloqueado pelo classificador — aditivo apenas.
- Deploy da Edge Function é ação do usuário: `npx supabase functions deploy sync-boletos --project-ref vhofmefbhtetyzuujelq` (bloqueado para o agente).
- Parsers **específicos por emissor**, não genéricos (YAGNI).
- Valores: despesas positivas; pagamentos/créditos (negativos) e linhas de total são descartados.
- Projeto sem framework de testes JS; funções puras testadas com `deno test`. Integração (wiring do sync) e UI verificadas manualmente (banco + app).

---

### Task 0: Obter amostras reais das faturas (pré-requisito dos parsers)

Sem o layout real do CSV Nubank e uma fatura Bradesco completa, os parsers seriam chute. Esta task coleta as amostras e as congela como fixtures.

**Files:**
- Create: `supabase/functions/sync-boletos/fixtures/bradesco-amazon.txt` (texto extraído do PDF)
- Create: `supabase/functions/sync-boletos/fixtures/nubank-extrato.csv` (CSV real)

**Interfaces:**
- Produces: dois arquivos de fixture usados por Task 2 e Task 3.

- [ ] **Step 1: Estender o endpoint de debug da função para dumpar CSV também**

Em [supabase/functions/sync-boletos/index.ts](../../../supabase/functions/sync-boletos/index.ts), no branch `debug_message_id`, `walkParts` só coleta PDF. Adicionar coleta de `text/csv` e devolver o conteúdo bruto no retorno de debug (junto de `pdfs`). (Ver Task 5 Step 1 para a mudança de `walkParts`; aqui basta o dump no debug.)

- [ ] **Step 2: Rodar o debug contra os e-mails reais**

Com a função atual já deployada, invocar o modo debug para: (a) a mensagem da fatura Amazon (`19f86ba683fef521`) → salvar o texto do PDF em `fixtures/bradesco-amazon.txt`; (b) a mensagem do extrato Nubank (`Extrato da fatura do Cartão Nubank`) → salvar o CSV em `fixtures/nubank-extrato.csv`. Alternativa se o debug não estiver acessível: o usuário anexa/cola os dois arquivos.

- [ ] **Step 3: Confirmar formato do CSV Nubank**

Abrir `fixtures/nubank-extrato.csv` e anotar as colunas reais no topo do arquivo de teste da Task 3 (o formato conhecido do "extrato da fatura" Nubank é `date,title,amount` com `date=YYYY-MM-DD` e `amount` decimal; **verificar** contra a amostra e ajustar se divergir).

- [ ] **Step 4: Commit**

```bash
git add supabase/functions/sync-boletos/fixtures/ supabase/functions/sync-boletos/index.ts
git commit -m "chore: fixtures reais das faturas Nubank/Amazon para os parsers"
```

---

### Task 1: Migration — tabela card_transactions + flag is_card

**Files:**
- Create: `supabase/migrations/20260722100000_card_transactions.sql`

**Interfaces:**
- Produces: tabela `public.card_transactions`, coluna `recurring_templates.is_card`.

- [ ] **Step 1: Escrever a migration**

```sql
-- Transações itemizadas das faturas de cartão. Escrita pela Edge Function
-- (service_role); lida pelo app via RLS. Substituída em bloco por (user,template,period).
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

create policy "own card_transactions - select"
  on public.card_transactions for select
  using (auth.uid() = user_id);

create index if not exists card_tx_idx
  on public.card_transactions (user_id, period, category);

alter table public.recurring_templates
  add column if not exists is_card boolean not null default false;
```

- [ ] **Step 2: Aplicar no remoto**

Run: `npx supabase db query --linked -f supabase/migrations/20260722100000_card_transactions.sql`
Expected: JSON `{"rows":[]}` sem erro.

- [ ] **Step 3: Verificar tabela e coluna**

Run (arquivo temp com): `select count(*) from card_transactions; select is_card from recurring_templates limit 1;`
Expected: `0` e `false`, sem erro.

- [ ] **Step 4: Commit**

```bash
git add supabase/migrations/20260722100000_card_transactions.sql
git commit -m "feat: tabela card_transactions e flag is_card"
```

---

### Task 2: Parser puro da fatura Bradesco (PDF → transações)

**Files:**
- Create: `supabase/functions/sync-boletos/parsers.ts`
- Create: `supabase/functions/sync-boletos/parsers_test.ts`

**Interfaces:**
- Produces:
  - `type RawTx = { txDate: string; description: string; amount: number }` (`txDate` = `YYYY-MM-DD`, `amount` positivo em reais)
  - `parseBradescoFatura(text: string, faturaYear: number): RawTx[]`

- [ ] **Step 1: Escrever o teste que falha** (`parsers_test.ts`)

```ts
import { assertEquals } from 'jsr:@std/assert@1'
import { parseBradescoFatura } from './parsers.ts'

const SAMPLE = `Data Descrição Valor R$
Nacionais em Reais (R$)
CARLOS F M BORGES 5373.63**.****.7011
11/06 AMAZON BR SAO PAULO BRA 168,27
11/06 AMAZONMKTPLC*TAURENESU SAO PAULO BRA 27,00
21/06 Amazon Prime Canais SAO PAULO BRA 16,90
25/06 PAGAMENTO RECEBIDO - OBRIGADO 547,75 -
08/07 Amazon Kindle Unltd SAO PAULO BRA 24,90`

Deno.test('parseBradescoFatura extrai débitos e ignora pagamento', () => {
  const txs = parseBradescoFatura(SAMPLE, 2026)
  assertEquals(txs.length, 4)
  assertEquals(txs[0], { txDate: '2026-06-11', description: 'AMAZON BR SAO PAULO BRA', amount: 168.27 })
  assertEquals(txs[3], { txDate: '2026-07-08', description: 'Amazon Kindle Unltd SAO PAULO BRA', amount: 24.90 })
  assertEquals(txs.some((t) => t.description.includes('PAGAMENTO')), false)
})
```

- [ ] **Step 2: Rodar o teste e ver falhar**

Run: `deno test supabase/functions/sync-boletos/parsers_test.ts`
Expected: FAIL — `parseBradescoFatura` não existe.

- [ ] **Step 3: Implementar o parser** (`parsers.ts`)

```ts
export type RawTx = { txDate: string; description: string; amount: number }

const brMoney = (s: string) => Number(s.replace(/\./g, '').replace(',', '.'))

// Linha de transação Bradesco: DD/MM  <descrição>  <valor>[ -]
// O sufixo " -" marca crédito/pagamento (ignorado). Ano vem da fatura porque
// a linha só traz dia/mês.
export function parseBradescoFatura(text: string, faturaYear: number): RawTx[] {
  const out: RawTx[] = []
  const re = /(\d{2})\/(\d{2})\s+(.+?)\s+(\d{1,3}(?:\.\d{3})*,\d{2})(\s*-)?\s*$/
  for (const line of text.split(/\r?\n/)) {
    const m = line.trim().match(re)
    if (!m) continue
    const [, dd, mm, descRaw, valueRaw, credit] = m
    if (credit) continue // pagamento/crédito
    const desc = descRaw.trim()
    if (/PAGAMENTO RECEBIDO/i.test(desc)) continue
    out.push({ txDate: `${faturaYear}-${mm}-${dd}`, description: desc, amount: brMoney(valueRaw) })
  }
  return out
}
```

- [ ] **Step 4: Rodar o teste e ver passar**

Run: `deno test supabase/functions/sync-boletos/parsers_test.ts`
Expected: PASS.

- [ ] **Step 5: Reconciliar contra a fixture real**

Adicionar um teste que lê `fixtures/bradesco-amazon.txt` (Task 0) e afirma `txs.length > 0` e que a soma bate aproximadamente com o total de compras da fatura. Ajustar o regex se a fixture real tiver variações (parcelas "01/12", tarifas, seção internacional). Rodar `deno test` até passar.

- [ ] **Step 6: Commit**

```bash
git add supabase/functions/sync-boletos/parsers.ts supabase/functions/sync-boletos/parsers_test.ts
git commit -m "feat: parser da fatura Bradesco (Amazon Card)"
```

---

### Task 3: Parser puro do CSV Nubank (CSV → transações)

**Files:**
- Modify: `supabase/functions/sync-boletos/parsers.ts`
- Modify: `supabase/functions/sync-boletos/parsers_test.ts`

**Interfaces:**
- Consumes: `RawTx` (Task 2).
- Produces: `parseNubankCsv(csv: string): RawTx[]`.

- [ ] **Step 1: Escrever o teste que falha**

```ts
import { parseNubankCsv } from './parsers.ts'

const CSV = `date,title,amount
2026-06-15,Drogaria Pacheco,45.90
2026-06-18,Posto Shell,120.00
2026-06-20,Estorno Loja X,-30.00`

Deno.test('parseNubankCsv lê débitos e ignora estorno negativo', () => {
  const txs = parseNubankCsv(CSV)
  assertEquals(txs.length, 2)
  assertEquals(txs[0], { txDate: '2026-06-15', description: 'Drogaria Pacheco', amount: 45.90 })
})
```

- [ ] **Step 2: Rodar o teste e ver falhar**

Run: `deno test supabase/functions/sync-boletos/parsers_test.ts`
Expected: FAIL — `parseNubankCsv` não existe.

- [ ] **Step 3: Implementar** (append em `parsers.ts`)

```ts
// CSV do "Extrato da fatura" Nubank: cabeçalho date,title,amount (verificado
// contra fixture na Task 0; ajustar índices se as colunas divergirem).
// amount negativo = estorno/crédito → ignorado.
export function parseNubankCsv(csv: string): RawTx[] {
  const lines = csv.trim().split(/\r?\n/)
  const header = lines.shift()?.toLowerCase().split(',') ?? []
  const di = header.indexOf('date'), ti = header.indexOf('title'), ai = header.indexOf('amount')
  const out: RawTx[] = []
  for (const line of lines) {
    const cols = line.split(',')
    const amount = Number(cols[ai])
    if (!Number.isFinite(amount) || amount <= 0) continue
    out.push({ txDate: cols[di], description: cols[ti].trim(), amount })
  }
  return out
}
```

- [ ] **Step 4: Rodar o teste e ver passar**

Run: `deno test supabase/functions/sync-boletos/parsers_test.ts`
Expected: PASS.

- [ ] **Step 5: Reconciliar contra a fixture real** (`fixtures/nubank-extrato.csv`)

Ajustar nomes/índices de coluna conforme o CSV real da Task 0. Se houver aspas em campos (descrição com vírgula), trocar o `split(',')` por um parse de CSV que respeite aspas. Rodar `deno test` até passar com a fixture real.

- [ ] **Step 6: Commit**

```bash
git add supabase/functions/sync-boletos/parsers.ts supabase/functions/sync-boletos/parsers_test.ts
git commit -m "feat: parser do CSV de extrato do Nubank"
```

---

### Task 4: Categorização por regras

**Files:**
- Modify: `supabase/functions/sync-boletos/parsers.ts`
- Modify: `supabase/functions/sync-boletos/parsers_test.ts`

**Interfaces:**
- Produces: `categorize(description: string): string`.

- [ ] **Step 1: Escrever o teste que falha**

```ts
import { categorize } from './parsers.ts'

Deno.test('categorize aplica regras e balde padrão', () => {
  assertEquals(categorize('Amazon Kindle Unltd'), 'Assinaturas')
  assertEquals(categorize('Amazon Prime Canais'), 'Assinaturas')
  assertEquals(categorize('AMAZONMKTPLC*TAURENESU'), 'Compras')
  assertEquals(categorize('Drogaria Pacheco'), 'Saúde')
  assertEquals(categorize('Posto Shell'), 'Transporte')
  assertEquals(categorize('Coisa Aleatoria'), 'Compras')
})
```

- [ ] **Step 2: Rodar o teste e ver falhar**

Run: `deno test supabase/functions/sync-boletos/parsers_test.ts`
Expected: FAIL — `categorize` não existe.

- [ ] **Step 3: Implementar** (append em `parsers.ts`)

```ts
// Regras palavra-chave → categoria. Ordem importa (primeira que casar vence).
// Balde padrão 'Compras'. Extensível: acrescente pares aqui.
const RULES: [RegExp, string][] = [
  [/kindle|prime|spotify|netflix|assinatura/i, 'Assinaturas'],
  [/drogaria|farmacia|farmácia|drncia|panvel|pacheco/i, 'Saúde'],
  [/posto|shell|ipiranga|combust|uber|99app|99\*/i, 'Transporte'],
  [/supermerc|mercado|hortifr|padaria|acougue|açougue|ifood|restaurante/i, 'Alimentação'],
]

export function categorize(description: string): string {
  for (const [re, cat] of RULES) if (re.test(description)) return cat
  return 'Compras'
}
```

- [ ] **Step 4: Rodar o teste e ver passar**

Run: `deno test supabase/functions/sync-boletos/parsers_test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add supabase/functions/sync-boletos/parsers.ts supabase/functions/sync-boletos/parsers_test.ts
git commit -m "feat: categorização de transações por regra"
```

---

### Task 5: Ligar a itemização no sync-boletos

**Files:**
- Modify: `supabase/functions/sync-boletos/index.ts`

**Interfaces:**
- Consumes: `parseBradescoFatura`, `parseNubankCsv`, `categorize`, `RawTx` (Tasks 2-4).
- Produces: gravação em `card_transactions` durante o sync.

- [ ] **Step 1: `walkParts` também coleta CSV**

Em `index.ts`, o acumulador de `walkParts` passa a guardar CSVs:

```ts
function walkParts(part: any, acc: { bodies: string[]; pdfs: { attachmentId: string }[]; csvs: { attachmentId: string }[] }) {
  if (!part) return
  const mime = part.mimeType || ''
  if ((mime === 'text/plain' || mime === 'text/html') && part.body?.data) acc.bodies.push(bytesToText(b64urlToBytes(part.body.data)))
  if (mime === 'application/pdf' && part.body?.attachmentId) acc.pdfs.push({ attachmentId: part.body.attachmentId })
  if ((mime === 'text/csv' || mime === 'application/csv') && part.body?.attachmentId) acc.csvs.push({ attachmentId: part.body.attachmentId })
  for (const p of part.parts || []) walkParts(p, acc)
}
```

Atualizar todas as inicializações de `acc` para incluir `csvs: []` (em `boletosFromMessage` e no branch de debug).

- [ ] **Step 2: Importar os parsers e escrever o gravador de transações**

No topo de `index.ts`: `import { parseBradescoFatura, parseNubankCsv, categorize, type RawTx } from './parsers.ts'`.

Adicionar função que substitui em bloco:

```ts
async function replaceCardTx(supabase: any, userId: string, templateId: string, period: string, txs: RawTx[], source: string) {
  await supabase.from('card_transactions').delete().eq('user_id', userId).eq('template_id', templateId).eq('period', period)
  if (!txs.length) return
  const rows = txs.map((t) => ({
    user_id: userId, template_id: templateId, period,
    tx_date: t.txDate, description: t.description, amount: t.amount,
    category: categorize(t.description), source,
  }))
  await supabase.from('card_transactions').insert(rows)
}
```

- [ ] **Step 3: Etapa de itemização no loop de `syncUser`**

Depois de gravar o boleto do template (dentro do `for (const b of boletos)` já existe o `period`), para templates `is_card`, itemizar usando o mesmo `period` da fatura. Bradesco: usa o texto do PDF já baixado. Nubank: busca o e-mail do extrato e baixa o CSV. Esqueleto após o bloco de boletos do template:

```ts
if (tpl.is_card && lastFaturaPeriod) {
  if (tpl.sender.includes('nubank')) {
    const listCsv = await gmail(`messages?q=${encodeURIComponent(`from:${tpl.sender} has:attachment subject:(Extrato fatura) newer_than:120d`)}&maxResults=3`, token)
    for (const m of listCsv.messages || []) {
      const msg = await gmail(`messages/${m.id}?format=full`, token)
      const acc = { bodies: [], pdfs: [], csvs: [] }
      walkParts(msg.payload, acc)
      for (const c of acc.csvs) {
        const att = await gmail(`messages/${m.id}/attachments/${c.attachmentId}`, token)
        if (att.data) await replaceCardTx(supabase, userId, tpl.id, lastFaturaPeriod, parseNubankCsv(bytesToText(b64urlToBytes(att.data))), 'nubank_csv')
      }
    }
  } else {
    // Bradesco: reaproveitar o texto do PDF da fatura. Guardar o texto ao ler o
    // boleto (adicionar coleta do texto do PDF no escopo do template) e chamar:
    // await replaceCardTx(supabase, userId, tpl.id, lastFaturaPeriod, parseBradescoFatura(faturaText, Number(lastFaturaPeriod.slice(0,4))), 'bradesco_pdf')
  }
}
```

Detalhe de implementação: `lastFaturaPeriod` e `faturaText` são capturados quando o boleto do template é lido (o `period` derivado do vencimento e o texto extraído do PDF). Guardar ambos em variáveis do escopo do `for (const tpl ...)`.

- [ ] **Step 4: Verificação manual (sem framework de integração)**

Após deploy (Task 8), rodar "Buscar boletos" e conferir no banco:
Run (arquivo temp): `select template_id, period, category, count(*), sum(amount) from card_transactions group by 1,2,3 order by 2;`
Expected: linhas do Nubank (categorias variadas) e Amazon (Compras/Assinaturas), sem pagamento/crédito.

- [ ] **Step 5: Commit**

```bash
git add supabase/functions/sync-boletos/index.ts
git commit -m "feat: itemizar faturas de cartão no sync (Nubank CSV + Bradesco PDF)"
```

---

### Task 6: Marcar templates de cartão como is_card

**Files:**
- Create: (arquivo SQL temp, não versionado)

**Interfaces:**
- Consumes: coluna `is_card` (Task 1).

- [ ] **Step 1: Marcar Nubank e Amazon**

Run (arquivo temp):
```sql
update recurring_templates set is_card = true
where sender = 'todomundo@nubank.com.br' or title = 'Amazon Card';
select title, is_card from recurring_templates where is_card;
```
Expected: 2 linhas `true` (Nubank, Amazon Card).

---

### Task 7: Relatório usa transações em vez do lump da fatura

**Files:**
- Modify: `src/composables/useBills.js` (ou novo `src/composables/useCardTransactions.js`)
- Modify: `src/app.vue` (computed `byCategory` ~L409; template do report)

**Interfaces:**
- Consumes: tabela `card_transactions` (RLS), flag `is_card` dos templates.
- Produces: `byCategory` analítico no report.

- [ ] **Step 1: Fetch das transações do mês**

Criar `src/composables/useCardTransactions.js` seguindo o padrão de [useBills.js](../../../src/composables/useBills.js): estado em escopo de módulo, `load(period)` que faz `supabase.from('card_transactions').select('*').eq('period', period)` quando `$isSupabaseConfigured`, mapeando snake→camel (`txDate`, `description`, `amount`, `category`). Sem Supabase, retorna `[]`.

- [ ] **Step 2: Saber quais bills são de cartão**

Expor no estado dos templates (useTemplates) o `isCard` por `templateId`, para o report identificar bills de fatura. Construir um `Set` de `templateId` com `isCard === true`.

- [ ] **Step 3: `byCategory` analítico**

Reescrever o computed `byCategory` em [src/app.vue:409](../../../src/app.vue#L409):

```js
const byCategory = computed(() => {
  const map = {}
  // bills não-cartão do mês
  for (const bill of monthBills.value) {
    if (cardTemplateIds.value.has(bill.templateId)) continue
    map[bill.category] = (map[bill.category] || 0) + Number(bill.amount || 0)
  }
  // transações itemizadas das faturas do mês
  for (const tx of cardTransactions.value) {
    map[tx.category] = (map[tx.category] || 0) + Number(tx.amount || 0)
  }
  const total = Object.values(map).reduce((s, v) => s + v, 0)
  return Object.entries(map)
    .map(([name, t]) => ({ name, total: t, pct: total ? Math.round((t / total) * 100) : 0 }))
    .sort((a, b) => b.total - a.total)
})
```

Carregar `cardTransactions` quando `reportMonth` muda (watch → `useCardTransactions().load(reportMonth)`).

- [ ] **Step 4: Verificação manual no app**

Run: `npm run dev` → abrir Relatório no mês da fatura. Conferir: categorias reais (Compras, Assinaturas, Saúde...) aparecem; a fatura do cartão não aparece como lump em "Moradia"; total por categoria bate com bills não-cartão + transações. "O que pagar" (dashboard) segue mostrando o boleto da fatura.

- [ ] **Step 5: Commit**

```bash
git add src/composables/useCardTransactions.js src/app.vue
git commit -m "feat: relatório analítico usa transações de cartão por categoria"
```

---

### Task 8: Deploy e verificação ponta-a-ponta

**Files:** nenhum (ação de deploy + verificação).

- [ ] **Step 1: Deploy da função** (ação do usuário)

Run: `npx supabase functions deploy sync-boletos --project-ref vhofmefbhtetyzuujelq`
Expected: deploy ok.

- [ ] **Step 2: Rodar "Buscar boletos" no app** e conferir `card_transactions` populada (query da Task 5 Step 4).

- [ ] **Step 3: Conferir idempotência**

Rodar "Buscar boletos" de novo; a contagem por (template, period) em `card_transactions` **não** muda (substituição em bloco).

- [ ] **Step 4: Conferir o Relatório** no mês da fatura (Task 7 Step 4).

---

## Notas de execução

- Tasks 2, 3, 4 são funções puras testáveis com `deno test` — TDD real. Tasks 5, 7, 8 são wiring/UI/deploy: verificação manual (o projeto não tem harness de integração/e2e).
- Task 0 é pré-requisito duro de 2 e 3: sem as fixtures reais, os regex/colunas são chute e vão falhar contra a fatura real.
- Se `deno` não estiver instalado: `scoop install deno` (o usuário usa scoop).
