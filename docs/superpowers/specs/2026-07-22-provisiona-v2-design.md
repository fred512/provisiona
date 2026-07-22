# Provisiona v2 — Controle financeiro por encaminhamento

Data: 2026-07-22

## Objetivo

Controle financeiro pessoal onde **encaminhar um documento pro Gmail é o único gesto**. O usuário manda boleto, fatura de cartão ou extrato de conta pro Gmail; o app lê, lança e analisa. Sem cadastrar despesa recorrente. Núcleo: **agilidade no lançamento** + **análise (despesa + receita = saldo)** + **"a pagar" por vencimento**.

Substitui o modelo v1 (`recurring_templates` → ocorrências), que exigia pré-cadastro de cada conta e era rígido.

## Fluxo

```
Você encaminha p/ Gmail → Edge Function varre → casa a ORIGEM cadastrada
→ parser do tipo → grava LANÇAMENTOS → conciliação → telas (A pagar / Análise)
```

## Conceitos

### Dois tipos de lançamento
- **Pagamento** — uma conta a pagar. Tem `vencimento`, `status`, lembrete, e código de pagamento (`linha_digitavel`/`pix_copia_cola`). Ex.: boleto EDP, fatura Nubank, fatura Amazon.
- **Detalhe** — uma transação de gasto/receita. Compõe a análise por categoria. Ex.: os 65 itens do CSV Nubank, os 9 do Bradesco, os débitos/créditos do extrato.

### Natureza (flag universal que decide o relatório)
Todo lançamento carrega `natureza`:
- **despesa** — gasto real → **entra** no relatório.
- **receita** — entrada real → **entra** no relatório.
- **apenas_pagamento** — só quita algo (fatura de cartão total; débito que paga um boleto) → **não** entra.
- **apenas_movimentacao** — transferência entre contas próprias → **não** entra.

**Relatório do mês** = Σ despesas + Σ receitas por natureza; **saldo** = receitas − despesas. `apenas_*` ficam de fora.

## Modelo de dados (novo; sai `recurring_templates`)

### `origens` — o padrão de leitura
```
id, user_id
remetente          -- from: do e-mail
assunto_contem     -- palavras AND no assunto (reusa subjectQuery)
anexo              -- pdf | csv | ofx | img | qualquer
tipo               -- boleto | fatura_cartao | extrato_conta | outro
parser             -- edp | bradesco_pdf | nubank_csv_cartao | nubank_extrato | caixa_extrato | boleto_generico
conta_id           -- conta a que o doc pertence (extrato); null p/ boleto avulso
categoria_default  -- categoria_id do cadastro (dropdown), nunca string livre
natureza_default   -- ex.: fatura_cartao → apenas_pagamento; EDP → despesa
ativo
```

### `contas`
```
id, user_id, nome (Nubank, Caixa), tipo (corrente | cartao)
```

### `categorias` — cadastro central (referenciado, nunca string livre)
```
id, user_id, nome, cor, ordem
```
Todo seletor de categoria (default da fonte, alvo de regra, reclassificação, agrupamento da Análise) aponta pra `categorias.id`. Muda nome/cor aqui → muda em todo lugar.

### `regras_categoria` — classificação automática (editável)
```
id, user_id, padrao (palavra/regex), categoria_id, ordem
```
A Edge Function aplica as regras do usuário na ingestão. Substitui o `categorize` fixo do código — que vira só o **seed** default no cadastro novo. Ex.: `farmácia|drogaria` → Saúde; `energia|edp|vivo|claro|telefone` → Contas.

### `lancamentos` — a unidade
```
id, user_id
origem_id          -- null se manual
conta_id
kind               -- pagamento | detalhe
sentido            -- entrada | saida
natureza           -- despesa | receita | apenas_pagamento | apenas_movimentacao
valor
data               -- data da compra/débito/emissão
vencimento         -- só pagamento
status             -- só pagamento: pendente | agendado | pago
linha_digitavel    -- só pagamento/boleto
pix_copia_cola     -- só pagamento/boleto
descricao
categoria_id       -- referência ao cadastro `categorias` (não string livre)
categoria_travada  -- bool: reclassificação manual → regra não sobrescreve
periodo            -- 'YYYY-MM' (agrupa a análise)
pagamento_id       -- detalhe → o pagamento (fatura) que ele compõe; null se avulso
conciliado_com     -- id do lançamento espelho (débito↔boleto, transferência)
hash               -- dedup de detalhe: sha(user_id, conta_id, data, valor, descricao)
created_at
```

**Idempotência:** ingestão substitui em bloco por (origem/conta, periodo) — reencaminhar o mesmo mês não duplica (padrão já validado na v1 com `card_transactions`).

## Deduplicação

Proteção contra reenviar o mesmo documento (esqueceu que já mandou). Três camadas, em ordem:

1. **replace-by-period (bloco).** Ingestão de fatura/extrato/CSV **apaga+regrava** por `(origem|conta, periodo)`. Reenviar o mês → sobrescreve idêntico, não soma. O período é determinístico (nome do CSV, fechamento da fatura, vencimento do boleto).
2. **Chave única do pagamento.** `linha_digitavel` (ou `pix_copia_cola`) é única por boleto → `unique(user_id, linha_digitavel)`. Um pagamento com aquela linha nunca vira dois, mesmo reenviado de outro e-mail ou de origem não cadastrada.
3. **Hash de conteúdo do detalhe.** Cada detalhe carrega `hash = sha(user_id, conta_id, data, valor, descricao)` com `unique(hash)`. Ingestão faz **upsert por hash**, não insert cego → pega transação repetida mesmo quando dois extratos **se sobrepõem** (ex.: exportou 01–30/jun e depois 15/jun–15/jul).

**O que NÃO é dedup:** `synced_messages` evita re-baixar a mesma *mensagem* do Gmail, mas reenvio = mensagem nova (id novo) → não segura duplicidade. Quem segura são as 3 camadas acima.

**Borda que fica manual:** doc avulso sem linha digitável e sem origem (recibo solto) — o hash ajuda, mas variação de descrição/valor pode escapar → cai em **"revisar"**. Aceito.

## Tipos de leitura + parsers

| Tipo | Origem (ex.) | Formato | Gera | Parser |
|---|---|---|---|---|
| **boleto** | EDP, água, mensalidade | PDF texto (linha digitável) | 1 **pagamento** `despesa` (com vencimento/lembrete/linha) | `boleto_generico` / `edp` (✅ `parseBoleto` reaproveitado) |
| **fatura_cartao** | Amazon/Bradesco, Nubank cartão | PDF/CSV itemizado | 1 **pagamento** `apenas_pagamento` + N **detalhes** `despesa` | `bradesco_pdf`, `nubank_csv_cartao` (✅ já temos) |
| **extrato_conta** | Nubank conta, Caixa | CSV/OFX | N **detalhes**: saída→despesa/pagto, entrada→receita/mov | `nubank_extrato`, `caixa_extrato` (❌ novos) |
| **outro** | não cadastrado | qualquer | nada → **"revisar"** | fallback |

## Categorização

Feita **por regras do usuário**, não fixa no código.
- Cada regra: `padrão → categoria` (a categoria vem do cadastro `categorias`, dropdown — nunca string livre).
- A Edge Function busca as regras do usuário e aplica na ingestão (primeira que casa vence; balde padrão se nenhuma). O `categorize` da v1 vira só o **seed** default do cadastro novo.
- **Override manual trava** (`categoria_travada`): reclassificou à mão → nenhuma regra sobrescreve.
- **Recategorizar:** re-aplica as regras no histórico quando o usuário muda uma regra (pula os travados).
- **Aprende:** ao reclassificar um lançamento, o app oferece *"criar regra: sempre que X → categoria"*.

## Conciliação

Casar dois lançamentos que são o mesmo dinheiro, pra não contar dobrado.

**A. Estrutural (sem matching):** a `origem` marca a fatura de cartão como `apenas_pagamento`; os itens são a despesa. Resolvido na ingestão.

**B. Por casamento (fuzzy):** chave = `valor` igual + `data` em janela (±3 dias) + dica de descrição (cedente/beneficiário). Três padrões:
1. **boleto ↔ débito no extrato** → débito vira `apenas_pagamento`; boleto vira `status=pago`.
2. **fatura_total ↔ débito no extrato** (crítico) → débito vira `apenas_pagamento` (senão soma com os itens = dobra).
3. **transferência entre contas** (saída conta A + entrada conta B, valor espelho) → ambos `apenas_movimentacao`.

**Confiança:** valor exato + data perto + descrição bate → **auto-concilia**; ambíguo (vários candidatos do mesmo valor) → **"revisar"** (nunca chuta). Grava `natureza`, `status`, `conciliado_com`.

Roda após cada ingestão, sobre a janela de datas. Idempotente — não mexe no que o usuário já confirmou.

## Agilidade de pagamento

Sem API de banco (não existe caminho oficial/seguro pra pagar/agendar no Nubank). O app **entrega o código**:
- Pagamento guarda `linha_digitavel` + `pix_copia_cola` (a EDP já traz PIX no boleto).
- Tela "A pagar": botão **copiar código / mostrar QR** → usuário cola no banco e confirma.
- **Ciclo fecha sozinho:** quando o extrato chega, a conciliação #1 marca `status=pago`.

## Seed histórico

Encaminhar os 12 meses de extratos + faturas → cada doc cai no seu `periodo` (nome do CSV Nubank, intervalo do extrato, fechamento da fatura). Análise do **ano inteiro** no dia 1. A fatura EDP ainda traz 13 meses de energia embutidos (tabela da pág. 2) — 1 doc = 1 ano de "Energia". Esforço one-time de bulk.

## Multiusuário (independente)

Cada conta é isolada por **RLS (`user_id`)** — já vale em toda tabela. Uso independente (ex.: a esposa) = **conta própria + Gmail próprio + dados isolados**, sem household/compartilhamento/centro-de-custo. Operacional: adicionar o e-mail dela como **test user** no consent screen do Google (modo testing, até 100), sem verificação. Abrir pro público (estranhos conectam Gmail) é outro projeto — o gate é a **verificação OAuth + avaliação CASA** do escopo `gmail.readonly`, não o código.

## UI

- `app.vue` — casca fina (nav + `<NuxtPage>`).
- `pages/` — 1 rota por tela: **A pagar** (pagamentos por vencimento, copiar/pagar), **Análise** (categoria, receita×despesa, saldo, ano), **Lançamentos** (lista, reclassificar via dropdown do cadastro), **Conciliar** (sugestões, 1-toque), **Configuração de leitura** (fontes: identificação + tipo/parser + defaults, categoria via cadastro), **Categorias & regras** (cadastro de categorias + regras padrão→categoria).
- `components/` — peças compartilhadas (`LancamentoRow`, `CategoriaBar`, `MoneyText`, `ContaPill`), extraídas só quando reusadas 2+.
- `composables/` — estado/dados: `useLancamentos`, `useOrigens`, `useContas`, `useConciliacao`, `useGmailSync` (mantém o padrão v1).

Roteamento `pages/` (não `activeView`) → botão voltar, deep link, code-split.

## Decisões fechadas
1. **Conciliação:** auto de alta confiança + fila de revisão.
2. **Dados:** começa limpo (descarta `bills`/`recurring_templates` v1) + seed do ano por encaminhamento.
3. **OCR:** fora do núcleo — exige texto (PDF/CSV/OFX); imagem → "revisar"; OCR via LLM vision só na Fase 3, se justificar.
4. **UI:** componentes por tela + `pages/` + composables.

## Reaproveita da v1
Encanamento Gmail (refresh token, Edge Function, `walkParts`, dedup por mensagem), `unpdf`, `parseBoleto`, `parseBradescoFatura`, `parseNubankCsv`, `categorize`, e o padrão replace-by-period. **Sai:** `recurring_templates`, `bills` como ocorrência, `card_transactions` (vira `lancamentos`).

## Fora de escopo (YAGNI)
- Pagamento/agendamento automático via API de banco (inviável/inseguro).
- Parser genérico multi-emissor (parsers específicos por fonte).
- OCR no núcleo.
- Categorização por IA (as regras são palavra-chave, editáveis pelo usuário).
- Centro de custo / household compartilhado (uso é independente por conta; RLS já isola).
- Abertura pública multi-tenant com verificação Google (projeto à parte).

## Fases
- **F1 Fundação** — `origens` + `contas` + `categorias` + `regras_categoria` + `lancamentos`; ingestão por origem com categorização por regra; tipos **boleto** + **fatura_cartao**; conciliação estrutural (fatura); telas A pagar / Análise (despesa) / Configuração de leitura / Categorias & regras. Copiar/pagar.
- **F2 Contas & saldo** — parsers `nubank_extrato` + `caixa_extrato`; receita/saldo; conciliação por casamento (3 padrões) + tela Conciliar; seed histórico do ano.
- **F3 Bordas** — OCR (LLM vision) p/ imagem, lembretes/alertas, refinos de categoria.

## Aberto p/ a implementação (não bloqueia a spec)
- Formato exato do **extrato de conta Nubank** e do **extrato Caixa** (colunas, sinais, OFX vs CSV) — pegar amostra real antes do parser (como fizemos com a fatura).
- Migração: confirmar descarte total dos dados v1 (sem migração).

## Critérios de sucesso
1. Encaminhar boleto/fatura/extrato → lançamentos aparecem com período, categoria e natureza corretos, sem duplicar em reenvio.
2. Fatura de cartão não conta dobrado (só os itens); débito que quita boleto/fatura vira `apenas_pagamento`; transferência entre contas vira `apenas_movimentacao`.
3. Análise mostra despesa por categoria, receita e saldo — do mês e do ano semeado.
4. "A pagar" lista por vencimento com copiar/pagar; status vira "pago" pela conciliação.
5. Zero `recurring_templates`.
