# SDD progress — Provisiona v2 F1

Plan: docs/superpowers/plans/2026-07-22-provisiona-v2-f1.md
Branch: redesign/v2

Task 1: complete (schema v2 + RLS aplicado em produção, tabelas vazias)
Task 2: complete (seed 6 cat / 5 regras / 2 contas / 3 origens em produção)
Task 3: complete (scaffold ingest: parsers.ts, boleto.ts, gmail.ts, index.ts esqueleto)
Task 4: complete (categorize.ts, pass 1, commit 6b221b7)
Task 5: complete (match.ts hash+matchOrigem, pass 2, commit 27ed7ac)
Task 6: código completo (ingestMessage boleto+fatura, upsert por linha, replace-by-período, dedup hash). Deploy pendente (usuário). Não testável local (sem Deno).
Task 7: complete (4 composables v2, lint ok)
GATE backend: Nubank OK (178 itens, replace-by-period ok). EDP ausente (sem email no Gmail). Amazon bug (parser 0 no PDF real) — debug branch add, aguarda dump.
Fix Amazon: unpdf entrega fatura em 1 linha; parser agora quebra por data + corta totais (test 2/2). Redeploy+re-sync pendente.
GATE backend FECHADO: Amazon(jun9/jul10/ago8)+Nubank(178) verificados; catch-all Compras add+backfill. Backend v2 ok ponta-a-ponta.
Task 6: complete (verificado em produção).
Task 8-12: complete (shell app.vue + pages/ + 5 telas + css v2; lint ok; npm run build OK).

=== F1 FECHADA ===
Task 8-13: telas + tema/avatar + sticky + filtro beneficiário em Lançamentos. F1 verificada visualmente pelo usuário. Debug endpoint mantido p/ F2.

=== F2 INICIADA ===
Migration beneficiario aplicada. Extratos achados no Gmail: Caixa 19f8a6272dc79c9f (pdf), Nubank conta 19f875c04a7f3eb7 (csv). Debug estendido p/ dumpar CSV. Aguarda dumps reais p/ escrever parsers caixa_extrato + nubank_extrato.
F2 extrato pipeline OK+verificado: Nubank conta 57tx (jun+jul), despesa/receita por sinal, beneficiario extraido, dedup por hash (0 dup no reenvio). Conciliação #3 (self-transfer) aplicada nos dados (SQL) + automatizada na função (titular do login). Receita real 611 (era 1861). Falta: Caixa OFX (comprovante PDF era imagem), tela Conciliar, conciliação #1 (fatura pagamento, precisa Caixa), analise por beneficiario/conta.
