// Testes do leitor de boletos. Rode com:
//   node --test supabase/functions/sync-boletos/boleto.test.ts   (Node 22.18+)
//   deno test supabase/functions/sync-boletos/boleto.test.ts
// Os códigos aqui são gerados pelo próprio teste (dígitos verificadores calculados),
// não são boletos de ninguém.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  candidateLines, dueDateFromText, dueDateFromFactor, isPlausibleAmount, isPlausibleDueDate,
  mod10, mod11Arrecadacao, mod11Bancario, parseBoleto,
} from './boleto.ts'

const NOW = Date.UTC(2026, 11, 17, 12) // 17/12/2026
const DAY = 86400000

// ---------- geradores ----------
function factorFor(iso: string) {
  // Fator novo (a partir de 22/02/2025 = 1000).
  return 1000 + Math.round((Date.parse(`${iso}T00:00:00Z`) - Date.UTC(2025, 1, 22)) / DAY)
}

function bancario(bank: string, iso: string, cents: number, free: string) {
  const factorValue = String(factorFor(iso)).padStart(4, '0') + String(cents).padStart(10, '0')
  const noDv = bank + '9' + factorValue + free // 43 dígitos
  assert.equal(noDv.length, 43)
  const dv = mod11Bancario(noDv)
  const barcode = noDv.slice(0, 4) + dv + noDv.slice(4)
  const f1 = barcode.slice(0, 4) + barcode.slice(19, 24)
  const f2 = barcode.slice(24, 34)
  const f3 = barcode.slice(34, 44)
  return f1 + mod10(f1) + f2 + mod10(f2) + f3 + mod10(f3) + barcode[4] + barcode.slice(5, 19)
}

function arrecadacao(segment: string, indicator: string, cents: number, rest: string) {
  const dvFn = indicator === '6' || indicator === '7' ? mod10 : mod11Arrecadacao
  const noDv = '8' + segment + indicator + String(cents).padStart(11, '0') + rest // 43
  assert.equal(noDv.length, 43)
  const barcode = noDv.slice(0, 3) + dvFn(noDv) + noDv.slice(3)
  let line = ''
  for (let i = 0; i < 44; i += 11) {
    const block = barcode.slice(i, i + 11)
    line += block + dvFn(block)
  }
  return line
}

const BANC = bancario('237', '2027-01-10', 220300, '3511020000694834680001552')
const CONSUMO_MOD10 = arrecadacao('4', '6', 30100, '00001234000098765432101234567')
const CONSUMO_MOD11 = arrecadacao('3', '8', 15990, '12345678901234567890123456789')

// ---------- linhas válidas continuam funcionando ----------
test('boleto bancário válido', () => {
  assert.equal(BANC.length, 47)
  assert.deepEqual(parseBoleto(BANC, NOW), { kind: 'bancario', amount: 2203, dueDate: '2027-01-10' })
  // com pontos e espaços, como aparece no boleto impresso
  const pretty = `${BANC.slice(0, 5)}.${BANC.slice(5, 10)} ${BANC.slice(10, 15)}.${BANC.slice(15, 21)} ${BANC.slice(21, 26)}.${BANC.slice(26, 32)} ${BANC[32]} ${BANC.slice(33)}`
  assert.equal(parseBoleto(pretty, NOW)?.amount, 2203)
})

test('conta de consumo válida (módulo 10 e módulo 11)', () => {
  assert.deepEqual(parseBoleto(CONSUMO_MOD10, NOW), { kind: 'arrecadacao', amount: 301, dueDate: null })
  assert.deepEqual(parseBoleto(CONSUMO_MOD11, NOW), { kind: 'arrecadacao', amount: 159.9, dueDate: null })
})

test('boleto de demonstração do app continua válido', () => {
  const parsed = parseBoleto('23793.51105 20000.694834 68000.155207 9 16510000220300', NOW)
  assert.equal(parsed?.kind, 'bancario')
  assert.equal(parsed?.amount, 2203)
})

// ---------- números que não são boleto são recusados ----------
test('48 dígitos começando com 8 sem dígitos verificadores certos', () => {
  // mesmo formato do caso real: começa com 8, valor enorme no meio
  assert.equal(parseBoleto('846000026073381540000000000000000000000000000000', NOW), null)
  // um dígito trocado numa linha válida
  const broken = CONSUMO_MOD10.slice(0, 20) + ((Number(CONSUMO_MOD10[20]) + 1) % 10) + CONSUMO_MOD10.slice(21)
  assert.equal(parseBoleto(broken, NOW), null)
})

test('47 dígitos que só passam nos DVs dos campos são recusados', () => {
  // campos 1-3 com DV de módulo 10 certo, mas DV geral errado
  const f1 = '111111111'; const f2 = '1111111111'; const f3 = '1111111111'
  const line = f1 + mod10(f1) + f2 + mod10(f2) + f3 + mod10(f3) + '0' + '75392607338154'
  assert.equal(line.length, 47)
  assert.equal(parseBoleto(line, NOW), null)
  // DV geral trocado numa linha válida
  const wrongDv = BANC.slice(0, 32) + ((Number(BANC[32]) + 1) % 10) + BANC.slice(33)
  assert.equal(parseBoleto(wrongDv, NOW), null)
})

test('recortes de 47/48 dígitos de um número comprido só passam se forem linha válida', () => {
  const text = `Pix 0002010102122685 Código ${CONSUMO_MOD10}7 lixo 123456789012345678901234567890123456789012345678901234`
  const valid = candidateLines(text).map((c) => parseBoleto(c, NOW)).filter(Boolean)
  assert.deepEqual(valid, [{ kind: 'arrecadacao', amount: 301, dueDate: null }])
})

// ---------- vencimento ----------
test('fator de vencimento fora da janela não vira data de 2018', () => {
  assert.equal(dueDateFromFactor(7539, NOW), null) // daria 29/05/2018 ou 2043
  assert.equal(dueDateFromFactor(factorFor('2027-01-10'), NOW), '2027-01-10')
})

test('vencimento lido do texto', () => {
  assert.equal(dueDateFromText('Data de vencimento: 01/12/2026', NOW), '2026-12-01')
  assert.equal(dueDateFromText('VENCIMENTO VALOR A PAGAR (R$) 01/12/2026 301,00', NOW), '2026-12-01')
  assert.equal(dueDateFromText('Vencimento: 29/05/2018', NOW), null)
  assert.equal(dueDateFromText('Vencimento: 31/02/2027', NOW), null)
  assert.equal(dueDateFromText('Após o vencimento serão cobrados 2% de multa', NOW), null)
})

test('janela de vencimento', () => {
  assert.equal(isPlausibleDueDate('2026-12-01', NOW), true)
  assert.equal(isPlausibleDueDate('2018-05-29', NOW), false)
  assert.equal(isPlausibleDueDate('2035-01-01', NOW), false)
  assert.equal(isPlausibleDueDate(null, NOW), false)
})

// ---------- valor ----------
test('valor implausível é descartado', () => {
  assert.equal(isPlausibleAmount(26073381.54), false)
  assert.equal(isPlausibleAmount(301), true)
  assert.equal(isPlausibleAmount(null), true)
  assert.equal(isPlausibleAmount(0), false)
  assert.equal(isPlausibleAmount(5000, 120), false) // mais de 10x o valor nominal do modelo
  assert.equal(isPlausibleAmount(1100, 120), true)
})
