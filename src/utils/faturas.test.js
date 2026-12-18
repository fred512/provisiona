// node --test src/utils/faturas.test.js
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { pagamentosDeFaturaLida } from './faturas.js'

const origens = [{ id: 'cartao', tipo: 'fatura_cartao' }, { id: 'conta', tipo: 'extrato_conta' }]
const compra = (valor, data, periodo) => ({ id: `c${data}`, origemId: 'cartao', kind: 'detalhe', natureza: 'despesa', valor, data, periodo })
const debito = (id, valor, data) => ({ id, origemId: 'conta', kind: 'detalhe', natureza: 'despesa', valor, data, periodo: data.slice(0, 7) })
const ids = (l) => [...pagamentosDeFaturaLida(l, origens)]

test('tira só o pagamento da fatura lida', () => {
  const compras = [compra(100.1, '2026-10-01', '2026-10'), compra(200.2, '2026-10-14', '2026-10')]
  assert.deepEqual(ids([...compras, debito('pago', 300.31, '2026-10-22'), debito('outro', 50, '2026-10-22')]), ['pago'])
  assert.deepEqual(ids([...compras, debito('a', 300.3, '2026-10-22'), debito('b', 300.3, '2026-10-23')]), ['a'])
})
test('fatura não lida, valor diferente ou fora do prazo continuam contando', () => {
  assert.deepEqual(ids([debito('x', 300.3, '2026-11-22')]), [])
  const c = compra(300.3, '2026-10-14', '2026-10')
  assert.deepEqual(ids([c, debito('menor', 250, '2026-10-22')]), [])
  assert.deepEqual(ids([c, debito('antes', 300.3, '2026-10-10'), debito('tarde', 300.3, '2026-12-01')]), [])
})
