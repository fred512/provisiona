<script setup>
import { computed, reactive, watchEffect } from 'vue'
import { useLancamentos } from '../composables/useLancamentos'
import { useCategorias } from '../composables/useCategorias'

const { lancamentos } = useLancamentos()
const { nomeCategoria, corCategoria } = useCategorias()

const money = (v) => new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(v || 0)
const mesLabel = (p) => p ? new Intl.DateTimeFormat('pt-BR', { month: 'short', year: '2-digit', timeZone: 'UTC' }).format(new Date(`${p}-01T12:00:00Z`)).replace('.', '') : ''
const fmtData = (d) => d ? d.slice(8, 10) + '/' + d.slice(5, 7) : ''

const periodos = computed(() => [...new Set(lancamentos.value.map((l) => l.periodo))].sort().reverse())
const ano = new Date().getUTCFullYear().toString()

const filtro = reactive({ modo: 'mes', mes: '', de: '', ate: '' })
watchEffect(() => { if (!filtro.mes && periodos.value.length) filtro.mes = periodos.value[0] })

const doPeriodo = computed(() => {
  if (filtro.modo === 'ano') return lancamentos.value.filter((l) => (l.periodo || '').startsWith(ano))
  if (filtro.modo === 'periodo') {
    if (!filtro.de || !filtro.ate) return []
    return lancamentos.value.filter((l) => l.data >= filtro.de && l.data <= filtro.ate)
  }
  return lancamentos.value.filter((l) => l.periodo === filtro.mes)
})

const soma = (list) => list.reduce((s, l) => s + l.valor, 0)
const despesas = computed(() => doPeriodo.value.filter((l) => l.natureza === 'despesa'))
const despesa = computed(() => soma(despesas.value))
const receita = computed(() => soma(doPeriodo.value.filter((l) => l.natureza === 'receita')))
const saldo = computed(() => receita.value - despesa.value)

const porCategoria = computed(() => {
  const map = {}
  for (const l of despesas.value) map[l.categoriaId] = (map[l.categoriaId] || 0) + l.valor
  const total = despesa.value || 1
  const max = Math.max(...Object.values(map), 1)
  return Object.entries(map)
    .map(([id, v]) => ({ id, nome: nomeCategoria(id), cor: corCategoria(id), total: v, pct: Math.round((v / total) * 100), bar: Math.round((v / max) * 100) }))
    .sort((a, b) => b.total - a.total)
})

const top5 = computed(() => [...despesas.value].sort((a, b) => b.valor - a.valor).slice(0, 5))
const topMax = computed(() => Math.max(...top5.value.map((l) => l.valor), 1))

// Com quem/onde mais gasta (beneficiário do extrato; lojista da fatura no fallback).
const porBeneficiario = computed(() => {
  const map = {}
  for (const l of despesas.value) {
    const key = ((l.beneficiario || l.descricao || '—').trim()) || '—'
    map[key] = (map[key] || 0) + l.valor
  }
  const arr = Object.entries(map).map(([nome, total]) => ({ nome, total })).sort((a, b) => b.total - a.total).slice(0, 8)
  const max = Math.max(...arr.map((x) => x.total), 1)
  return arr.map((x) => ({ ...x, bar: Math.round((x.total / max) * 100) }))
})
</script>

<template>
  <section>
    <div class="head"><div class="eyebrow">Dashboard financeiro</div><h2>Análise</h2></div>

    <div class="filters">
      <button class="chip" :class="{ on: filtro.modo === 'mes' }" @click="filtro.modo = 'mes'">Mês</button>
      <button class="chip" :class="{ on: filtro.modo === 'ano' }" @click="filtro.modo = 'ano'">Ano {{ ano }}</button>
      <button class="chip" :class="{ on: filtro.modo === 'periodo' }" @click="filtro.modo = 'periodo'">Período</button>
    </div>
    <div v-if="filtro.modo === 'mes'" class="filters">
      <button v-for="p in periodos" :key="p" class="chip" :class="{ on: p === filtro.mes }" @click="filtro.mes = p">{{ mesLabel(p) }}</button>
    </div>
    <div v-else-if="filtro.modo === 'periodo'" style="display:flex;gap:8px;margin:2px 0 12px">
      <input v-model="filtro.de" type="date" style="flex:1"><input v-model="filtro.ate" type="date" style="flex:1">
    </div>

    <div class="split" style="grid-template-columns:1fr 1fr 1fr">
      <div class="card"><div class="lab">Despesa</div><div class="val neg" style="font-size:15px">{{ money(despesa) }}</div></div>
      <div class="card"><div class="lab">Receita</div><div class="val pos" style="font-size:15px">{{ money(receita) }}</div></div>
      <div class="card"><div class="lab">Saldo</div><div class="val" :class="saldo >= 0 ? 'pos' : 'neg'" style="font-size:15px">{{ money(saldo) }}</div></div>
    </div>
    <div class="subline" style="margin:-2px 0 18px">{{ doPeriodo.length }} lançamentos no período</div>

    <div class="eyebrow" style="margin-bottom:6px">Despesa por categoria</div>
    <div v-for="c in porCategoria" :key="c.id || 'sem'" class="catrow">
      <span>{{ c.nome }}</span>
      <span class="bar"><i :style="{ width: c.bar + '%', background: c.cor }"></i></span>
      <span class="cash">{{ money(c.total) }} · {{ c.pct }}%</span>
    </div>
    <p v-if="!porCategoria.length" class="empty">Sem despesas no período.</p>

    <template v-if="top5.length">
      <div class="eyebrow" style="margin:22px 0 8px">Top 5 maiores despesas</div>
      <div v-for="(l, i) in top5" :key="l.id" class="catrow" style="grid-template-columns:20px 1fr auto">
        <b style="font-family:var(--mono);color:var(--acid);font-size:12px">{{ i + 1 }}</b>
        <div style="min-width:0">
          <div style="font-size:12.5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">{{ l.descricao }}</div>
          <span class="bar" style="margin-top:5px"><i :style="{ width: Math.round(l.valor / topMax * 100) + '%', background: 'var(--peach)' }"></i></span>
          <small style="color:var(--faint);font-size:10px">{{ fmtData(l.data) }}</small>
        </div>
        <span class="cash">{{ money(l.valor) }}</span>
      </div>
    </template>

    <template v-if="porBeneficiario.length">
      <div class="eyebrow" style="margin:22px 0 8px">Top beneficiários</div>
      <div v-for="(b, i) in porBeneficiario" :key="b.nome" class="catrow" style="grid-template-columns:20px 1fr auto">
        <b style="font-family:var(--mono);color:var(--acid);font-size:12px">{{ i + 1 }}</b>
        <div style="min-width:0">
          <div style="font-size:12.5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">{{ b.nome }}</div>
          <span class="bar" style="margin-top:5px"><i :style="{ width: b.bar + '%', background: 'var(--blue)' }"></i></span>
        </div>
        <span class="cash">{{ money(b.total) }}</span>
      </div>
    </template>
  </section>
</template>
