<script setup>
import { computed, ref } from 'vue'
import { useLancamentos } from '../composables/useLancamentos'
import { useCategorias } from '../composables/useCategorias'

const { lancamentos, reclassificar } = useLancamentos()
const { categorias, saveRegra, nomeCategoria } = useCategorias()

const money = (v) => new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(v || 0)
const fmtData = (d) => d ? d.slice(8, 10) + '/' + d.slice(5, 7) : ''
const natLabel = (n) => ({ despesa: 'despesa', receita: 'receita', apenas_pagamento: 'só pagto', apenas_movimentacao: 'movimentação' }[n] || n)

const periodos = computed(() => ['todos', ...[...new Set(lancamentos.value.map((l) => l.periodo))].sort().reverse()])
const mes = ref('todos')
const busca = ref('')

const lista = computed(() => {
  const q = busca.value.trim().toLowerCase()
  return lancamentos.value.filter((l) => {
    if (mes.value !== 'todos' && l.periodo !== mes.value) return false
    if (q && !(l.descricao || '').toLowerCase().includes(q)) return false
    return true
  })
})
const resumo = computed(() => {
  const r = { despesa: 0, receita: 0, mov: 0 }
  for (const l of lista.value) {
    if (l.natureza === 'despesa') r.despesa += l.valor
    else if (l.natureza === 'receita') r.receita += l.valor
    else r.mov += l.valor // apenas_movimentacao + apenas_pagamento
  }
  return r
})

async function mudar(l, e) {
  const catId = e.target.value || null
  await reclassificar(l.id, catId)
  if (!catId) return
  const chave = (l.beneficiario || l.descricao || '').trim()
  if (!chave) return
  const padrao = window.prompt(`Criar regra "sempre que casar → ${nomeCategoria(catId)}"?\nEdite o texto (ex.: encurte pra pegar os parecidos) ou cancele:`, chave)
  if (padrao && padrao.trim()) await saveRegra({ padrao: padrao.trim(), categoriaId: catId, ordem: 5 })
}
</script>

<template>
  <section>
    <div class="sticky-head">
      <div class="head" style="display:flex;justify-content:space-between;align-items:flex-end;gap:14px;flex-wrap:wrap;padding-bottom:10px">
        <div><div class="eyebrow">Tudo que entrou</div><h2 style="margin-top:4px">Lançamentos</h2></div>
        <div class="lz-resumo">
          <span><i>Despesa</i><b class="neg">{{ money(resumo.despesa) }}</b></span>
          <span><i>Receita</i><b class="pos">{{ money(resumo.receita) }}</b></span>
          <span><i>Movim.</i><b class="mut">{{ money(resumo.mov) }}</b></span>
          <span><i>Itens</i><b>{{ lista.length }}</b></span>
        </div>
      </div>
      <div style="margin-bottom:8px;display:flex;gap:8px">
        <input v-model="busca" style="flex:1" placeholder="🔍 filtrar por beneficiário / lojista">
        <button v-if="busca" class="btn" title="Limpar filtro" @click="busca = ''">✕</button>
      </div>
      <div class="filters" style="padding-bottom:6px">
        <button v-for="p in periodos" :key="p" class="chip" :class="{ on: p === mes }" @click="mes = p">{{ p }}</button>
      </div>
    </div>

    <div v-if="busca" class="subline" style="color:var(--acid);margin:10px 0 2px">
      Gasto com “{{ busca }}”: <b>{{ money(resumo.despesa) }}</b> · {{ lista.length }} lançamento(s)
    </div>

    <div v-for="l in lista" :key="l.id" class="lz">
      <span class="d">{{ fmtData(l.data) }}</span>
      <div class="desc">
        <strong>{{ l.descricao }} <span class="nat" :class="l.natureza">{{ natLabel(l.natureza) }}</span></strong>
        <small>
          <select :value="l.categoriaId || ''" @change="mudar(l, $event)">
            <option value="">— categoria —</option>
            <option v-for="c in categorias" :key="c.id" :value="c.id">{{ c.nome }}</option>
          </select>
        </small>
      </div>
      <span class="v">{{ money(l.valor) }}</span>
    </div>
    <p v-if="!lista.length" class="empty">Nada aqui. Ajuste o filtro ou encaminhe um documento pro Gmail.</p>
  </section>
</template>
