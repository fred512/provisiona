# Provisiona v2 — F1 (Fundação) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Substituir o modelo v1 (templates→ocorrências) por ingestão de documentos encaminhados ao Gmail: origens + categorias/regras + lançamentos, com tipos **boleto** e **fatura de cartão**, categorização por regra do usuário, dedup, conciliação estrutural, e as telas A pagar / Análise / Lançamentos / Configuração de leitura / Categorias & regras.

**Architecture:** Nova Edge Function `ingest` (Deno) casa cada e-mail a uma `origem`, roteia pro parser do tipo, grava `lancamentos` (idempotente por dedup). Frontend Nuxt com `pages/` + composables lê `lancamentos` e agrega. Parsers puros reaproveitados da v1.

**Tech Stack:** Supabase (Postgres + Edge Functions Deno), unpdf, Nuxt 4 / Vue 3 / Quasar, `node --test` (Node 24, strip-types) para funções puras.

## Global Constraints

- Frontend camelCase ↔ banco snake_case; mapeadores em composables (padrão [useBills.js](../../../src/composables/useBills.js)).
- `service_role` nunca no frontend; app lê via RLS (`auth.uid()`). Edge Function escreve via `service_role`.
- Migrations via `npx supabase db query --linked -f <arquivo>`. **Aditivo apenas** — `DROP` é bloqueado pelo classificador; tabelas v1 ficam dormentes (não dropar).
- Deploy da Edge Function é ação do usuário: `npx supabase functions deploy ingest --project-ref vhofmefbhtetyzuujelq`.
- Parsers específicos por fonte (YAGNI). Categoria sempre `categoria_id` (referência), nunca string livre.
- Sem framework de UI/integração: funções puras via `node --test`; edge/UI verificados manualmente (DB + app).
- Project ref Supabase: `vhofmefbhtetyzuujelq`. user_id de teste: `e55d5628-6c43-4f62-bea5-bfb8d89bb76a`.

---

### Task 1: Migration — schema v2 + RLS + seed

**Files:**
- Create: `supabase/migrations/20260722140000_v2_schema.sql`

**Interfaces:**
- Produces: tabelas `contas`, `categorias`, `regras_categoria`, `origens`, `lancamentos` (com RLS + constraints).

- [ ] **Step 1: Escrever a migration**

```sql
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
```

- [ ] **Step 2: Aplicar no remoto**

Run: `npx supabase db query --linked -f supabase/migrations/20260722140000_v2_schema.sql`
Expected: `{"rows":[]}` sem erro.

- [ ] **Step 3: Verificar**

Run (arquivo temp): `select count(*) from lancamentos; select count(*) from origens;`
Expected: `0` e `0`, sem erro.

- [ ] **Step 4: Commit**

```bash
git add supabase/migrations/20260722140000_v2_schema.sql
git commit -m "feat(v2): schema origens/contas/categorias/lancamentos + RLS"
```

---

### Task 2: Seed de categorias, regras e origens do usuário

**Files:**
- Create: `supabase/seed/v2_seed.sql` (aplicado via CLI; não é migration versionada de schema)

**Interfaces:**
- Consumes: schema (Task 1).
- Produces: categorias + regras + origens iniciais do user de teste, prontas pra ingestão da Task 6.

- [ ] **Step 1: Escrever o seed** (categorias, regras a partir do `categorize` v1, contas, origens reais)

```sql
-- categorias
insert into categorias (user_id, nome, cor, ordem) values
 ('e55d5628-6c43-4f62-bea5-bfb8d89bb76a','Alimentação','#78d8a2',1),
 ('e55d5628-6c43-4f62-bea5-bfb8d89bb76a','Saúde','#e5674e',2),
 ('e55d5628-6c43-4f62-bea5-bfb8d89bb76a','Transporte','#f0a868',3),
 ('e55d5628-6c43-4f62-bea5-bfb8d89bb76a','Assinaturas','#b7a8ef',4),
 ('e55d5628-6c43-4f62-bea5-bfb8d89bb76a','Contas','#7fb0e6',5),
 ('e55d5628-6c43-4f62-bea5-bfb8d89bb76a','Compras','#c7f04a',6)
on conflict do nothing;
-- regras (padrão → categoria)
insert into regras_categoria (user_id, padrao, categoria_id, ordem)
select u, p, (select id from categorias where user_id=u and nome=c), o from (values
 ('e55d5628-6c43-4f62-bea5-bfb8d89bb76a','drogaria|drogasil|farm[aá]cia|pacheco|panvel','Saúde',1),
 ('e55d5628-6c43-4f62-bea5-bfb8d89bb76a','uber|99 ?ride|posto|shell|ipiranga','Transporte',2),
 ('e55d5628-6c43-4f62-bea5-bfb8d89bb76a','kindle|prime|spotify|netflix|hbo|google one|microsoft|assinatura','Assinaturas',3),
 ('e55d5628-6c43-4f62-bea5-bfb8d89bb76a','energia|edp|vivo|claro|telefone|iptu|condom','Contas',4),
 ('e55d5628-6c43-4f62-bea5-bfb8d89bb76a','carone|extrabom|mercad|padaria|restaurante|boteco|ifood|cacau','Alimentação',5)
) as v(u,p,c,o);
-- contas + origens reais
insert into contas (user_id, nome, tipo) values
 ('e55d5628-6c43-4f62-bea5-bfb8d89bb76a','Nubank','corrente'),
 ('e55d5628-6c43-4f62-bea5-bfb8d89bb76a','Caixa','corrente') on conflict do nothing;
insert into origens (user_id, nome, remetente, assunto_contem, anexo, tipo, parser, categoria_default, natureza_default, ativo)
values
 ('e55d5628-6c43-4f62-bea5-bfb8d89bb76a','Conta de Luz EDP','edp','', 'pdf','boleto','boleto_generico',
   (select id from categorias where user_id='e55d5628-6c43-4f62-bea5-bfb8d89bb76a' and nome='Contas'),'despesa',true),
 ('e55d5628-6c43-4f62-bea5-bfb8d89bb76a','Nubank cartão','todomundo@nubank.com.br','Extrato fatura','csv','fatura_cartao','nubank_csv_cartao',null,'apenas_pagamento',true),
 ('e55d5628-6c43-4f62-bea5-bfb8d89bb76a','Amazon Card','appcartoesbradesco@bradesco.com.br','Lançamentos','pdf','fatura_cartao','bradesco_pdf',null,'apenas_pagamento',true);
```

- [ ] **Step 2: Aplicar**

Run: `npx supabase db query --linked -f supabase/seed/v2_seed.sql`
Expected: sem erro.

- [ ] **Step 3: Verificar**

Run (temp): `select nome, tipo, parser from origens; select nome from categorias order by ordem;`
Expected: 3 origens, 6 categorias.

- [ ] **Step 4: Commit**

```bash
git add supabase/seed/v2_seed.sql
git commit -m "feat(v2): seed de categorias, regras e origens reais"
```

---

### Task 3: Scaffold da Edge Function `ingest` + parsers reaproveitados

**Files:**
- Create: `supabase/functions/ingest/parsers.ts` (copiar de [sync-boletos/parsers.ts](../../../supabase/functions/sync-boletos/parsers.ts): `parseBradescoFatura`, `parseNubankCsv`, `RawTx`; **sem** `categorize` — vira DB-driven na Task 4)
- Create: `supabase/functions/ingest/boleto.ts` (copiar `mod10`, `dueDateFromFactor`, `parseBoleto`, `candidateLines`, `dueDateFromText` de [sync-boletos/index.ts](../../../supabase/functions/sync-boletos/index.ts))
- Create: `supabase/functions/ingest/gmail.ts` (copiar `b64urlToBytes`, `bytesToText`, `googleAccessToken`, `gmail`, `walkParts` com `Parts`/`Attach`, `pdfText`, `normalizeText`)
- Create: `supabase/functions/ingest/index.ts` (esqueleto Deno.serve + CORS, igual sync-boletos)

**Interfaces:**
- Produces: helpers importáveis pelas próximas tasks. Sem lógica nova — é reorganização.

- [ ] **Step 1: Copiar os módulos** dos arquivos v1 indicados, ajustando imports relativos. `walkParts` mantém a detecção por extensão (`.pdf`/`.csv`) já feita na v1.

- [ ] **Step 2: Esqueleto `index.ts`** com `Deno.serve`, CORS, leitura de secrets (`SUPABASE_URL`, `SERVICE_ROLE_KEY`, `GOOGLE_CLIENT_ID/SECRET`), resolução de `targetUserId` por JWT (igual sync-boletos). Corpo `syncUser` vazio por enquanto (`return { userId, ingested: 0 }`).

- [ ] **Step 3: Sanity** — `node -e "require('fs').accessSync('supabase/functions/ingest/index.ts')"` (só confirma que existe). Deno não roda local; verificação real no deploy (Task 7).

- [ ] **Step 4: Commit**

```bash
git add supabase/functions/ingest/
git commit -m "feat(v2): scaffold da função ingest + parsers reaproveitados"
```

---

### Task 4: Motor de categorização DB-driven (puro) + teste

**Files:**
- Create: `supabase/functions/ingest/categorize.ts`
- Create: `supabase/functions/ingest/categorize.test.ts`

**Interfaces:**
- Produces: `type Regra = { padrao: string; categoria_id: string; ordem: number }` e `resolveCategoria(descricao: string, regras: Regra[]): string | null` (primeira regra cuja `padrao` casa, por `ordem`; `null` se nenhuma).

- [ ] **Step 1: Teste que falha** (`categorize.test.ts`)

```ts
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { resolveCategoria } from './categorize.ts'

const regras = [
  { padrao: 'drogaria|drogasil', categoria_id: 'saude', ordem: 1 },
  { padrao: 'kindle|netflix', categoria_id: 'assin', ordem: 2 },
]
test('resolveCategoria casa por ordem, null se nenhuma', () => {
  assert.equal(resolveCategoria('Drogasil 123', regras), 'saude')
  assert.equal(resolveCategoria('Netflix.Com', regras), 'assin')
  assert.equal(resolveCategoria('Loja Aleatoria', regras), null)
})
```

- [ ] **Step 2: Rodar e ver falhar**

Run: `node --test supabase/functions/ingest/categorize.test.ts`
Expected: FAIL — `resolveCategoria` não existe.

- [ ] **Step 3: Implementar** (`categorize.ts`)

```ts
export type Regra = { padrao: string; categoria_id: string; ordem: number }

export function resolveCategoria(descricao: string, regras: Regra[]): string | null {
  for (const r of [...regras].sort((a, b) => a.ordem - b.ordem)) {
    try { if (new RegExp(r.padrao, 'i').test(descricao)) return r.categoria_id } catch { /* padrão inválido ignora */ }
  }
  return null
}
```

- [ ] **Step 4: Rodar e ver passar**

Run: `node --test supabase/functions/ingest/categorize.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add supabase/functions/ingest/categorize.ts supabase/functions/ingest/categorize.test.ts
git commit -m "feat(v2): motor de categorização por regra do usuário"
```

---

### Task 5: Dedup hash + matching de origem (puros) + testes

**Files:**
- Create: `supabase/functions/ingest/match.ts`
- Create: `supabase/functions/ingest/match.test.ts`

**Interfaces:**
- Consumes: nada.
- Produces:
  - `txHash(userId, contaId, data, valor, descricao): Promise<string>` (sha-256 hex; usa `crypto.subtle`, disponível em Deno e Node 24).
  - `type OrigemLite = { id: string; remetente: string|null; assunto_contem: string|null; anexo: string|null }`
  - `matchOrigem(msg: {from: string; subject: string; anexos: string[]}, origens: OrigemLite[]): OrigemLite | null`

- [ ] **Step 1: Teste que falha**

```ts
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { txHash, matchOrigem } from './match.ts'

test('txHash é estável e determinístico', async () => {
  const a = await txHash('u','c','2026-06-14',162.66,'Carone')
  const b = await txHash('u','c','2026-06-14',162.66,'Carone')
  assert.equal(a, b); assert.equal(a.length, 64)
})
test('matchOrigem casa remetente + assunto + anexo', () => {
  const origens = [
    { id:'edp', remetente:'edp', assunto_contem:'', anexo:'pdf' },
    { id:'nu', remetente:'todomundo@nubank.com.br', assunto_contem:'Extrato fatura', anexo:'csv' },
  ]
  const nu = matchOrigem({ from:'todomundo@nubank.com.br', subject:'Extrato da fatura do Cartão Nubank', anexos:['Nubank_2026-06.csv'] }, origens)
  assert.equal(nu?.id, 'nu')
  const edp = matchOrigem({ from:'faturas@edp.com.br', subject:'Sua conta', anexos:['x.pdf'] }, origens)
  assert.equal(edp?.id, 'edp')
  assert.equal(matchOrigem({ from:'ninguem@x.com', subject:'oi', anexos:[] }, origens), null)
})
```

- [ ] **Step 2: Rodar e ver falhar**

Run: `node --test supabase/functions/ingest/match.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implementar** (`match.ts`)

```ts
export async function txHash(userId: string, contaId: string, data: string, valor: number, descricao: string): Promise<string> {
  const s = `${userId}|${contaId}|${data}|${valor.toFixed(2)}|${descricao.trim().toLowerCase()}`
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s))
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

export type OrigemLite = { id: string; remetente: string | null; assunto_contem: string | null; anexo: string | null }

const words = (s: string) => (s || '').toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w.length >= 3)

export function matchOrigem(
  msg: { from: string; subject: string; anexos: string[] }, origens: OrigemLite[],
): OrigemLite | null {
  const from = (msg.from || '').toLowerCase()
  const subj = (msg.subject || '').toLowerCase()
  const exts = msg.anexos.map((a) => a.toLowerCase().split('.').pop() || '')
  for (const o of origens) {
    if (o.remetente && !from.includes(o.remetente.toLowerCase())) continue
    if (o.assunto_contem && !words(o.assunto_contem).every((w) => subj.includes(w))) continue
    if (o.anexo && o.anexo !== 'qualquer' && !exts.includes(o.anexo.toLowerCase())) continue
    return o
  }
  return null
}
```

- [ ] **Step 4: Rodar e ver passar**

Run: `node --test supabase/functions/ingest/match.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add supabase/functions/ingest/match.ts supabase/functions/ingest/match.test.ts
git commit -m "feat(v2): dedup hash + matching de origem"
```

---

### Task 6: Ingestão — orquestração no `ingest/index.ts`

**Files:**
- Modify: `supabase/functions/ingest/index.ts`

**Interfaces:**
- Consumes: `parsers.ts`, `boleto.ts`, `gmail.ts`, `categorize.ts`, `match.ts`.
- Produces: `syncUser` que varre o Gmail e grava `lancamentos`.

- [ ] **Step 1: Implementar `syncUser`** (busca por origem, roteia parser, grava). Fluxo por origem:

```ts
// pseudo-real; usa os helpers das tasks 3-5
async function syncUser(supabase, userId, clientId, clientSecret) {
  const token = await googleAccessToken(...)
  const { data: origens } = await supabase.from('origens').select('*').eq('user_id', userId).eq('ativo', true)
  const { data: regras } = await supabase.from('regras_categoria').select('padrao,categoria_id,ordem').eq('user_id', userId)
  let ingested = 0
  for (const o of origens || []) {
    let q = 'has:attachment newer_than:400d'
    if (o.remetente) q += ` from:${o.remetente}`
    if (o.assunto_contem) q += ` subject:(${subjectQuery(o.assunto_contem)})`
    const list = await gmail(`messages?q=${encodeURIComponent(q)}&maxResults=12`, token)
    for (const m of list.messages || []) {
      // dedup por mensagem (synced_messages, reaproveita v1) — evita reprocesso
      const msg = await gmail(`messages/${m.id}?format=full`, token)
      const acc = { bodies: [], pdfs: [], csvs: [] }; walkParts(msg.payload, acc)
      ingested += await ingestMessage(supabase, userId, o, regras, acc, m.id, token)
    }
  }
  return { userId, ingested }
}
```

`ingestMessage` por tipo da origem:
- **boleto:** roda `parseBoleto` sobre `candidateLines(pdfText(...))` → 1 `lancamento` kind=pagamento, sentido=saida, natureza=`o.natureza_default||'despesa'`, valor/vencimento do boleto, `linha_digitavel`, `categoria_id`=`o.categoria_default`, periodo=vencimento.slice(0,7). Upsert por `unique(user_id, linha_digitavel)` (onConflict → update).
- **fatura_cartao:** 1 `lancamento` kind=pagamento natureza=`apenas_pagamento` (o total, se houver boleto) + N `detalhe` dos itens (`parseNubankCsv`/`parseBradescoFatura`). Cada detalhe: kind=detalhe, sentido=saida, natureza=despesa, `categoria_id`=`resolveCategoria(desc, regras)`||default, `hash`=`txHash(...)`, periodo. **Replace-by-period**: `delete where origem_id=o.id and periodo=P` antes do insert (idempotência), depois insert (o `unique(hash)` protege sobreposição).
- Conciliação estrutural já resolvida: a fatura entra `apenas_pagamento` pela origem; itens `despesa`.

- [ ] **Step 2: Deploy** (usuário)

Run: `npx supabase functions deploy ingest --project-ref vhofmefbhtetyzuujelq`
Expected: deploy ok (sobe index + os módulos importados).

- [ ] **Step 3: Verificação manual** — invocar via app (Task 13) ou, provisoriamente, adicionar botão temporário; conferir no banco:

Run (temp): `select kind, natureza, count(*), sum(valor) from lancamentos group by 1,2;`
Expected: pagamentos (EDP despesa; faturas apenas_pagamento) + detalhes despesa (itens Nubank/Amazon), sem duplicar em 2ª execução.

- [ ] **Step 4: Commit**

```bash
git add supabase/functions/ingest/index.ts
git commit -m "feat(v2): ingestão de boleto e fatura em lancamentos"
```

---

### Task 7: Composables v2

**Files:**
- Create: `src/composables/useLancamentos.js`, `useOrigens.js`, `useContas.js`, `useCategorias.js`

**Interfaces:**
- Produces: estado + `load*()` seguindo o padrão de [useBills.js](../../../src/composables/useBills.js) (módulo-scoped ref, RLS, map snake→camel). `useLancamentos` expõe `lancamentos`, `loadLancamentos(periodo)`, `reclassificar(id, categoriaId)` (seta `categoria_id` + `categoria_travada=true`). `useCategorias` expõe `categorias`, `regras`, CRUD. `useOrigens` CRUD de origens.

- [ ] **Step 1: `useCategorias.js`** (fonte única de categorias p/ dropdowns) — fetch `categorias` + `regras_categoria`; `saveCategoria`, `saveRegra`, `removeRegra`.
- [ ] **Step 2: `useLancamentos.js`** — `loadLancamentos(periodo)` = `select * eq periodo`; map; `reclassificar` = update `{categoria_id, categoria_travada:true}`.
- [ ] **Step 3: `useContas.js` / `useOrigens.js`** — CRUD simples.
- [ ] **Step 4: Lint** — `npx eslint src/composables/*.js` → sem erros.
- [ ] **Step 5: Commit** — `git commit -m "feat(v2): composables lancamentos/origens/contas/categorias"`

---

### Task 8: Shell + roteamento (`pages/`)

**Files:**
- Modify: `src/app.vue` (vira casca: topbar + nav + `<NuxtPage/>`)
- Create: `src/pages/index.vue` (redireciona p/ `/a-pagar`)
- Modify: `nuxt.config.ts` se preciso habilitar `pages/`

**Interfaces:**
- Produces: navegação entre as 5 rotas; `app.vue` sem lógica de tela.

- [ ] **Step 1:** Extrair a topbar/nav do `app.vue` atual; trocar o switch `activeView` por `<NuxtPage/>`; nav vira `<NuxtLink>` pras rotas `/a-pagar /analise /lancamentos /config-leitura /categorias`.
- [ ] **Step 2:** `npm run dev` → navegar entre rotas (páginas placeholder). Botão voltar do browser funciona.
- [ ] **Step 3: Commit** — `git commit -m "feat(v2): shell + pages routing"`

---

### Task 9: Página "Categorias & regras" + "Configuração de leitura"

**Files:**
- Create: `src/pages/categorias.vue`, `src/pages/config-leitura.vue`

**Interfaces:**
- Consumes: `useCategorias`, `useOrigens`, `useContas`.

- [ ] **Step 1:** `categorias.vue` — lista de categorias (nome/cor) editável + lista de regras (`padrao` → categoria via **dropdown do cadastro**), add/remove. Botão "recategorizar" (chama update em massa dos não-travados — pode ser fase seguinte, deixar stub com aviso).
- [ ] **Step 2:** `config-leitura.vue` — lista de origens; form: nome, remetente, assunto_contem, anexo, tipo, parser, conta (dropdown), **categoria_default (dropdown do cadastro)**, natureza_default, ativo. Layout conforme o mockup aprovado (tela Origens).
- [ ] **Step 3: Verificação manual** — `npm run dev`: criar categoria, criar regra apontando pra ela, criar/editar origem; recarregar e ver persistir.
- [ ] **Step 4: Commit** — `git commit -m "feat(v2): telas categorias e configuração de leitura"`

---

### Task 10: Página "Lançamentos"

**Files:**
- Create: `src/pages/lancamentos.vue`

**Interfaces:**
- Consumes: `useLancamentos`, `useCategorias`.

- [ ] **Step 1:** Lista por período (filtro mês/conta/natureza); cada linha: data, descrição, valor, chip de natureza, **dropdown de categoria** (reclassificar → trava). Layout do mockup (tela Lançamentos).
- [ ] **Step 2: Verificação manual** — reclassificar um lançamento; recarregar; categoria persistiu e ficou travada.
- [ ] **Step 3: Commit** — `git commit -m "feat(v2): tela lançamentos + reclassificar"`

---

### Task 11: Página "Análise"

**Files:**
- Create: `src/pages/analise.vue`

**Interfaces:**
- Consumes: `useLancamentos`, `useCategorias`.

- [ ] **Step 1:** Computeds sobre `lancamentos` do período:

```js
const doMes = computed(() => lancamentos.value.filter((l) => l.periodo === mes.value))
const despesa = computed(() => sum(doMes.value.filter((l) => l.natureza === 'despesa')))
const receita = computed(() => sum(doMes.value.filter((l) => l.natureza === 'receita')))
const saldo = computed(() => receita.value - despesa.value)
const porCategoria = computed(() => {
  const map = {}
  for (const l of doMes.value) if (l.natureza === 'despesa') map[l.categoriaId] = (map[l.categoriaId]||0) + Number(l.valor)
  // resolve nome/cor via useCategorias; ordena desc
  ...
})
```
`apenas_*` ficam de fora naturalmente. Barras por categoria + saldo + receita/despesa; tendência (barras por mês). Layout do mockup (tela Análise).

- [ ] **Step 2: Verificação manual** — após ingestão, Análise mostra categorias reais; fatura de cartão **não** aparece como lump; saldo = receita − despesa.
- [ ] **Step 3: Commit** — `git commit -m "feat(v2): tela análise por categoria e saldo"`

---

### Task 12: Página "A pagar"

**Files:**
- Create: `src/pages/a-pagar.vue`

**Interfaces:**
- Consumes: `useLancamentos`.

- [ ] **Step 1:** Lista de `kind='pagamento'` com `status!='pago'`, ordenada por `vencimento`; cada linha: dia/mês, título, valor, chip de urgência (vence em Nd / atrasado), botão **copiar** (`pix_copia_cola` || `linha_digitavel`) via `navigator.clipboard`. Total do mês no topo. Layout do mockup (tela A pagar).
- [ ] **Step 2:** Botão dispara a ingestão: `supabase.functions.invoke('ingest')` + reload (equivalente ao "Buscar boletos" v1).
- [ ] **Step 3: Verificação manual** — clicar buscar; pagamentos aparecem por vencimento; copiar coloca a linha/PIX no clipboard.
- [ ] **Step 4: Commit** — `git commit -m "feat(v2): tela a pagar + copiar código + disparar ingestão"`

---

### Task 13: Verificação ponta-a-ponta (F1)

**Files:** nenhum.

- [ ] **Step 1:** `npm run dev`; login; **A pagar → Buscar** dispara `ingest`.
- [ ] **Step 2:** Conferir no banco: `lancamentos` populada (EDP pagamento; faturas apenas_pagamento + itens despesa), sem duplicar em 2ª busca (dedup barcode/hash).
- [ ] **Step 3:** Análise mostra categorias reais e saldo; A pagar lista por vencimento; reclassificar em Lançamentos trava a categoria; criar regra em Categorias afeta próximas ingestões.
- [ ] **Step 4:** Marcar F1 concluída; abrir plano da F2 (extratos Nubank/Caixa + saldo + conciliação fuzzy) — **pré-requisito: amostra real dos extratos** (como fizemos com a fatura).

---

## Notas de execução
- Tasks 4 e 5 são funções puras com `node --test` (TDD real). Tasks 1-2 (SQL via CLI), 3/6 (edge, deploy do usuário), 7-13 (UI, verificação manual).
- Reaproveita da v1 sem reescrever: `parseBoleto`, `parseBradescoFatura`, `parseNubankCsv`, Gmail plumbing. `categorize` da v1 virou o **seed** (Task 2), não código.
- Fora desta fase: parsers de extrato, receita/saldo cheio, conciliação por casamento, OCR — vão pra F2/F3.
