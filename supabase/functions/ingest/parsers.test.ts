// Regressão: o unpdf real entrega a fatura Bradesco numa LINHA SÓ (sem quebras).
// Este texto é o dump real (message 19f86f2b3c8413a2).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { bradescoTotalFatura, bradescoVencimento, nubankTotalFatura, parseBradescoFatura, parseCaixaExtrato, parseNubankCsv, parseNubankFaturaPdf, parseNubankExtrato, type RawTx } from './parsers.ts'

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

test('parseCaixaExtrato: extrato por período (D/C, favorecido, ignora saldo)', () => {
  const txt = [
    '30/06/2026 - 00:00:00 000000 SALDO DIA 0,00 C 8.799,38 C',
    '30/06/2026 - 10:19:00 301019 PAGAMENTO DE BOLETO Clube de Natacao E **165.207/0*** 315,00 D 8.799,38 C',
    '30/06/2026 - 01:02:41 300102 PIX RECEBIDO Secr. Da Receita F **394.460/0*** 4.291,08 C 9.114,38 C',
    '25/06/2026 - 07:48:02 250748 PAGAMENTO DE BOLETO Banco Bradescard S **184.779/0*** 547,75 D 4.823,30 C',
    '20/06/2026 - 02:16:46 000000 SALARIO CAIXA 6.668,79 C 7.227,36 C',
    '08/06/2026 - 11:12:25 081112 PIX ENVIADO Souza Eventos **681.518/0*** 200,00 D 1.095,47 C',
  ].join('\n')
  const txs = parseCaixaExtrato(txt)
  assert.equal(txs.length, 5) // SALDO DIA fora
  const boleto = txs.find((t) => t.beneficiario.startsWith('Clube'))
  assert.equal(boleto.valor, -315)
  assert.equal(boleto.beneficiario, 'Clube de Natacao E')
  const salario = txs.find((t) => t.descricao.includes('SALARIO'))
  assert.equal(salario.valor, 6668.79)
  const pelada = txs.find((t) => t.beneficiario === 'Souza Eventos')
  assert.equal(pelada.valor, -200)
  const amazon = txs.find((t) => t.beneficiario.startsWith('Banco Bradescard'))
  assert.equal(amazon.valor, -547.75)
})

test('parseNubankCsv: BR money entre aspas', () => {
  const csv = 'date,title,amount\n2026-06-14,Carone Jdpenha,"162,66"\n2026-06-13,"IOF de ""x""","5,83"'
  const txs = parseNubankCsv(csv)
  assert.equal(txs.length, 2)
  assert.deepEqual(txs[0], { txDate: '2026-06-14', description: 'Carone Jdpenha', amount: 162.66 })
})

test('parseCaixaExtrato: "Extrato por período" do app, sem hora', () => {
  const txt = 'Data Mov. Nr. Doc. Histórico Valor Saldo 01/07/2026 010630 PAG FONE 301,00 D 8.498,38 C 01/07/2026 011711 ENVIO PIX 700,00 D 7.798,38 C 01/07/2026 000000 SALDO DIA 0,00 C 7.798,38 C 15/07/2026 000000 CR DIV RH 10.618,22 C 18.416,60 C'
  const txs = parseCaixaExtrato(txt)
  assert.equal(txs.length, 3)
  assert.deepEqual(txs[0], { txDate: '2026-07-01', valor: -301, ident: '010630', descricao: 'PAG FONE', beneficiario: 'PAG FONE' })
  assert.equal(txs[2].valor, 10618.22)
  assert.equal(txs[2].ident, '')
})

test('parseNubankFaturaPdf: transações, quebra de página, câmbio e pagamento', () => {
  const txt = 'RESUMO ... TRANSAÇÕES DE 15 DEZ A 15 JAN Fulano R$ 100,00 20 DEZ •••• 5840 Dl*99 Ride R$ 17,50 20 DEZ •••• 5840 Dl*99 Ride R$ 17,50 ' +
    '7 de 8 FULANO FATURA 22 JAN 2027 EMISSÃO E ENVIO 15 JAN 2027 TRANSAÇÕES DE 15 DEZ A 15 JAN ' +
    '03 JAN •••• 5840 Openai *Chatgpt BRL 99.90 = USD 19.59 Conversão: USD 1 = R$ 5,29 R$ 103,74 05 JAN Pagamento em 05 JAN −R$ 50,00 10 JAN Estorno −R$ 3,00'
  const txs = parseNubankFaturaPdf(txt, 2027, 1)
  assert.equal(txs.length, 4) // o pagamento fica fora
  assert.deepEqual(txs[3], { txDate: '2027-01-10', description: 'Estorno', amount: -3 })
  assert.deepEqual(txs[0], { txDate: '2026-12-20', description: 'Dl*99 Ride', amount: 17.5 })
  assert.deepEqual(txs[2], { txDate: '2027-01-03', description: 'Openai *Chatgpt BRL 99.90 = USD 19.59', amount: 103.74 })
})

test('estorno entra negativo no CSV do Nubank e no Bradescard; pagamento não', () => {
  const csv = 'date,title,amount\n2026-06-14,Loja,"100,00"\n2026-06-15,Estorno de Loja,"-40,00"\n2026-06-16,Pagamento recebido,"-500,00"'
  assert.deepEqual(parseNubankCsv(csv).map((t) => t.amount), [100, -40])
  const mensal = FATURA_MENSAL.replace('05/11 AMAZON', '28/10 ESTORNO LOJA 10,00 - 05/11 AMAZON')
  assert.deepEqual(parseBradescoFatura(mensal, 2026).map((t) => t.amount), [40, 25.5, -10, 1084.9])
  const antigo = REAL_ONE_LINE.replace('21/05 Amazon', '22/05 ESTORNO LOJA SA -15,00 21/05 Amazon')
  assert.equal(sum(parseBradescoFatura(antigo, 2026)), 532.75)
})

// "Fatura mensal" baixada do app Bradescard: o "Total da fatura" vem no topo,
// antes da tabela de lançamentos. Texto sintético, no formato do unpdf.
const FATURA_MENSAL = 'Fatura mensal Pág. 1/3 FULANO DE TAL AMAZON MASTERCARD PLATINUM 0000.00**.****.0000 Total da fatura R$ 150,40 Vencimento 25/11/2026 Resumo da fatura Saldo anterior R$ 50,00 (-) Créditos/Pagamentos R$ 50,00- (+) Compras/Débitos R$ 150,40 Data de Vencimento 25/11/2026 Fatura mensal Pág. 2/3 Data Descrição Valor R$ Nacionais em Reais (R$) FULANO DE TAL 0000.00**.****.0000 13/10 AMAZONMKTPLC*LOJAUM SAO PAULO BRA 40,00 20/10 UBER *TRIP SAO PAULO BRA 25,50 26/10 PAGAMENTO RECEBIDO - OBRIGADO 50,00 - 05/11 AMAZON MARKETPLACE SAO PAULO BRA 1.084,90 Lançamentos Total parcelado para as próximas faturas Próxima fatura R$ 0,00 Total para as próximas faturas R$ 0,00 Limites Compras R$ 6.000,00 R$ 150,40'

test('parseBradescoFatura: Fatura mensal com total no topo', () => {
  const txs = parseBradescoFatura(FATURA_MENSAL, 2026)
  assert.deepEqual(txs.map((t) => [t.txDate, t.amount]), [['2026-10-13', 40], ['2026-10-20', 25.5], ['2026-11-05', 1084.9]])
  assert.equal(txs[1].description, 'UBER *TRIP SAO PAULO BRA')
})

test('bradescoTotalFatura: total da Fatura mensal', () => {
  assert.equal(bradescoTotalFatura(FATURA_MENSAL), 150.4)
  assert.equal(bradescoTotalFatura('Total da fatura R$ 1.234,56 Vencimento'), 1234.56)
  assert.equal(bradescoTotalFatura('sem total aqui'), null)
  assert.equal(bradescoVencimento(FATURA_MENSAL), '2026-11-25')
  assert.equal(nubankTotalFatura('Total a pagar R$ 99,00 RESUMO DA FATURA ATUAL Fatura anterior R$ 10,00 Total a pagar R$ 4.302,79 Pagamento'), 4302.79)
  assert.equal(nubankTotalFatura('Total a pagar R$ 99,00'), null)
})
