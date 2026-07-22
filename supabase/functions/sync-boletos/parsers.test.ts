// Testes das funções puras contra as fixtures reais. Roda no Node:
//   node --test supabase/functions/sync-boletos/parsers.test.ts
// (não é importado por index.ts → não entra no bundle Deno da função.)
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { parseNubankCsv, parseBradescoFatura, categorize, type RawTx } from './parsers.ts'

const here = import.meta.dirname
const sum = (txs: RawTx[]) => Math.round(txs.reduce((s, t) => s + t.amount, 0) * 100) / 100

test('parseBradescoFatura: extrai débitos, ignora saldo/pagamento, soma bate', () => {
  const text = readFileSync(`${here}/fixtures/bradesco-amazon.txt`, 'utf8')
  const txs = parseBradescoFatura(text, 2026)
  assert.equal(txs.length, 9)
  assert.deepEqual(txs[0], { txDate: '2026-05-08', description: 'Amazon Kindle Unltd SA', amount: 24.90 })
  // índice 2 (o 27/04 PAGAMENTO é excluído, desloca): descrição multi-linha
  // "AMAZONMKTPLC*JDRCOMERC" + "SA" juntadas
  assert.deepEqual(txs[2], { txDate: '2026-04-26', description: 'AMAZONMKTPLC*JDRCOMERC SA', amount: 24.90 })
  assert.deepEqual(txs[3], { txDate: '2026-04-25', description: 'AMAZONMKTPLC*KEFRENNMA SA', amount: 152.90 })
  assert.equal(txs.some((t) => /SALDO|PAGAMENTO/i.test(t.description)), false)
  assert.equal(txs.some((t) => t.amount <= 0), false)
  assert.equal(sum(txs), 485.10)
})

test('parseNubankCsv: parse com aspas/vírgula e BR money', () => {
  const csv = readFileSync(`${here}/fixtures/nubank-2026-06.csv`, 'utf8')
  const txs = parseNubankCsv(csv)
  assert.deepEqual(txs[0], { txDate: '2026-06-14', description: 'Carone Jdpenha', amount: 162.66 })
  // campo com vírgula e aspas duplas escapadas
  const iof = txs.find((t) => t.description.startsWith('IOF de'))
  assert.deepEqual(iof, { txDate: '2026-05-31', description: 'IOF de "Yoga-Go.Io_adn"', amount: 5.83 })
  assert.equal(txs.every((t) => t.amount > 0), true)
  assert.equal(txs.length, 65)
})

test('categorize: regras e balde padrão', () => {
  assert.equal(categorize('Amazon Kindle Unltd SA'), 'Assinaturas')
  assert.equal(categorize('Netflix.Com'), 'Assinaturas')
  assert.equal(categorize('Dm*Spotify'), 'Assinaturas')
  assert.equal(categorize('IOF de "Deepseek"'), 'Tarifas')
  assert.equal(categorize('Drogarias Pacheco'), 'Saúde')
  assert.equal(categorize('Drogasil1231'), 'Saúde')
  assert.equal(categorize('Pg *99 Ride'), 'Transporte')
  assert.equal(categorize('Rm Posto Marcela'), 'Transporte')
  assert.equal(categorize('Carone Jdpenha'), 'Alimentação')
  assert.equal(categorize('Salsa Restaurante'), 'Alimentação')
  assert.equal(categorize('AMAZONMKTPLC*JDRCOMERC SA'), 'Compras')
  assert.equal(categorize('Wizmartes'), 'Compras')
})
