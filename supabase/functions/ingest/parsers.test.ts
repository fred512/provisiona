// Regressão: o unpdf real entrega a fatura Bradesco numa LINHA SÓ (sem quebras).
// Este texto é o dump real (message 19f86f2b3c8413a2).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseBradescoFatura, parseNubankCsv, parseNubankExtrato, type RawTx } from './parsers.ts'

const REAL_ONE_LINE = 'XXXX.XXXX.XXXX.7011 Aplicativo Bradesco Cartões Data: 21/07/2026 - 20:11 Situação do Extrato: FECHADO CARLOS F M BORGES - AMAZON MASTERCARD PLATINUM Data Histórico Moeda de origem US$ Cotação US$ R$ - SALDO ANTERIOR 485,10 10/06 AMAZONMKTPLC*FREITASEF SA 75,72 08/06 Amazon Kindle Unltd SA 24,90 01/06 DROGARIAS PACHECO SA VI 109,58 01/06 DROGASIL1231 VI 162,97 01/06 ALLE MULTIFRANQUIAS EN VI 21,90 27/05 AMAZONMKTPLC*BAGGIOCOF SA 25,90 26/05 AMAZON BR SA 31,98 26/05 AMAZON BR SA 51,80 25/05 PAGAMENTO RECEBIDO - OBRI -485,10 21/05 Amazon Prime Canais SA 16,90 14/05 AMAZON BR SA 26,10 . Total para CARLOS F M BORGES . . . R$ 547,75 . Total da Fatura em Real . . . R$ 547,75'

const sum = (txs: RawTx[]) => Math.round(txs.reduce((s, t) => s + t.amount, 0) * 100) / 100

test('parseBradescoFatura: fatura em linha única (unpdf real)', () => {
  const txs = parseBradescoFatura(REAL_ONE_LINE, 2026)
  assert.equal(txs.length, 10)
  assert.deepEqual(txs[0], { txDate: '2026-06-10', description: 'AMAZONMKTPLC*FREITASEF SA', amount: 75.72 })
  assert.equal(txs.some((t) => /SALDO|PAGAMENTO/i.test(t.description)), false)
  assert.equal(txs.some((t) => t.amount <= 0), false)
  assert.equal(sum(txs), 547.75)
  // não pode vazar o cabeçalho "21/07/2026" como transação
  assert.equal(txs.some((t) => t.txDate === '2026-07-21'), false)
})

test('parseNubankExtrato: conta CSV (sinal, ponto, beneficiário)', () => {
  const csv = 'Data,Valor,Identificador,Descrição\n'
    + '01/06/2026,-0.01,u1,Transferência enviada pelo Pix - CARLOS FREDERICO DE MENDONCA BORGES - •••.487.171-•• - CAIXA ECONOMICA FEDERAL Agência: 167\n'
    + '03/06/2026,-133.22,u2,Compra no débito - EXTRABOM  PRAIA DO SUA\n'
    + '03/06/2026,400.00,u3,Transferência recebida pelo Pix - FULANO - CAIXA\n'
    + '15/06/2026,0.41,u4,Crédito em conta'
  const txs = parseNubankExtrato(csv)
  assert.equal(txs.length, 4)
  assert.equal(txs[0].txDate, '2026-06-01')
  assert.equal(txs[0].valor, -0.01)
  assert.equal(txs[0].beneficiario, 'CARLOS FREDERICO DE MENDONCA BORGES')
  assert.equal(txs[1].beneficiario, 'EXTRABOM  PRAIA DO SUA')
  assert.equal(txs[2].valor, 400)
  assert.equal(txs[3].beneficiario, '') // "Crédito em conta" sem " - "
})

test('parseNubankCsv: BR money entre aspas', () => {
  const csv = 'date,title,amount\n2026-06-14,Carone Jdpenha,"162,66"\n2026-06-13,"IOF de ""x""","5,83"'
  const txs = parseNubankCsv(csv)
  assert.equal(txs.length, 2)
  assert.deepEqual(txs[0], { txDate: '2026-06-14', description: 'Carone Jdpenha', amount: 162.66 })
})
