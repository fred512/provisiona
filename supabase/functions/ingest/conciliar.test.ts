import assert from 'node:assert/strict'
import { conciliar } from './conciliar.ts'

const deb = (hash: string, valor: number, data: string) => ({ hash, valor, data, descricao: `PAG ${hash}` })

Deno.test('marca a conta com um único débito igual na janela', () => {
  const r = conciliar([{ id: 'uvv', amount: 2203, due_date: '2026-12-05' }], [deb('a', 2203, '2026-12-03'), deb('b', 2203, '2026-11-10')], new Set())
  assert.deepEqual(r.map((x) => [x.billId, x.hash]), [['uvv', 'a']])
})

Deno.test('fora da janela, valor diferente ou débito já usado: não marca', () => {
  const bills = [{ id: 'x', amount: 301, due_date: '2026-08-01' }]
  assert.equal(conciliar(bills, [deb('a', 301, '2026-08-07')], new Set()).length, 0) // +6 dias
  assert.equal(conciliar(bills, [deb('a', 301, '2026-07-16')], new Set()).length, 0) // -16 dias
  assert.equal(conciliar(bills, [deb('a', 301.5, '2026-08-01')], new Set()).length, 0)
  assert.equal(conciliar(bills, [deb('a', 301, '2026-08-01')], new Set(['a'])).length, 0)
  assert.equal(conciliar([{ id: 'y', amount: null, due_date: '2026-08-01' }], [deb('a', 301, '2026-08-01')], new Set()).length, 0)
})

Deno.test('dois débitos iguais na janela: ambíguo, não marca', () => {
  assert.equal(conciliar([{ id: 'x', amount: 315, due_date: '2026-06-01' }], [deb('a', 315, '2026-05-28'), deb('b', 315, '2026-06-02')], new Set()).length, 0)
})

Deno.test('meses seguidos não disputam o mesmo débito', () => {
  const r = conciliar(
    [{ id: 'jun', amount: 315, due_date: '2026-06-30' }, { id: 'mai', amount: 315, due_date: '2026-05-31' }],
    [deb('a', 315, '2026-05-30'), deb('b', 315, '2026-06-29')], new Set())
  assert.deepEqual(r.map((x) => [x.billId, x.hash]), [['mai', 'a'], ['jun', 'b']])
})

Deno.test('Pix sem destinatário casa por valor e data; forma de pagamento separa Pix de boleto', () => {
  const debs = [{ hash: 'p', valor: 550, data: '2026-09-24', descricao: 'DEB PIX CH' }, { hash: 'b', valor: 550, data: '2026-09-25', descricao: 'PAG BOLETO' }]
  const r = conciliar([{ id: 'van', amount: 550, due_date: '2026-10-05', payment_method: 'Pix' }], debs, new Set())
  assert.deepEqual(r.map((x) => [x.billId, x.hash]), [['van', 'p']])
  assert.equal(conciliar([{ id: 'van', amount: 550, due_date: '2026-10-05' }], debs, new Set()).length, 0) // sem forma: ambíguo
})

Deno.test('UVV: com desconto até o dia 1º (+fim de semana), valor cheio depois', () => {
  const uvv = (due: string, ate: string) => ({ id: due, amount: 1982.7, nominal_amount: 2203, discount_until: ate, due_date: due, payment_method: 'Boleto' })
  const debs = [
    { hash: 'jul', valor: 1982.7, data: '2026-07-01', descricao: 'PAG BOLETO' },
    { hash: 'ago', valor: 1982.7, data: '2026-08-03', descricao: 'PAG BOLETO' }, // 01/08 foi sábado
    { hash: 'set', valor: 2203, data: '2026-09-08', descricao: 'PAG BOLETO' },
  ]
  const r = conciliar([uvv('2026-07-05', '2026-07-01'), uvv('2026-08-05', '2026-08-01'), uvv('2026-09-05', '2026-09-01')], debs, new Set())
  assert.deepEqual(r.map((x) => [x.billId, x.hash]), [['2026-07-05', 'jul'], ['2026-08-05', 'ago'], ['2026-09-05', 'set']])
  // pagou cheio antes do dia 1º: não casa com o valor com desconto
  assert.equal(conciliar([uvv('2026-10-05', '2026-10-01')], [{ hash: 'x', valor: 1982.7, data: '2026-10-08', descricao: 'PAG BOLETO' }], new Set()).length, 0)
})
