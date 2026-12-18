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
