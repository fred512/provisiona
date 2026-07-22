import { test } from 'node:test'
import assert from 'node:assert/strict'
import { resolveCategoria } from './categorize.ts'

const regras = [
  { padrao: 'drogaria|drogasil', categoria_id: 'saude', ordem: 1 },
  { padrao: 'kindle|netflix', categoria_id: 'assin', ordem: 2 },
]
test('resolveCategoria casa por ordem, null se nenhuma', () => {
  assert.equal(resolveCategoria('Drogasil 123', regras), 'saude')
  assert.equal(resolveCategoria('Netflix.Com', regras), 'assin')
  assert.equal(resolveCategoria('Loja Aleatoria', regras), null)
})
