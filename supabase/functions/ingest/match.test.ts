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
