<script setup>
import { computed, ref, watchEffect } from 'vue'
import { useLancamentos } from '../composables/useLancamentos'
import { useCategorias } from '../composables/useCategorias'

const { lancamentos } = useLancamentos()
const { nomeCategoria, corCategoria } = useCategorias()

const money = (v) => new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(v || 0)
const mesLabel = (p) => p ? new Intl.DateTimeFormat('pt-BR', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${p}-01T12:00:00Z`)) : ''

const periodos = computed(() => [...new Set(lancamentos.value.map((l) => l.periodo))].sort().reverse())
const mes = ref('')
watchEffect(() => { if ((!mes.value || !periodos.value.includes(mes.value)) && periodos.value.length) mes.value = periodos.value[0] })

const doMes = computed(() => lancamentos.value.filter((l) => l.periodo === mes.value))
const soma = (list) => list.reduce((s, l) => s + l.valor, 0)
const despesa = computed(() => soma(doMes.value.filter((l) => l.natureza === 'despesa')))
const receita = computed(() => soma(doMes.value.filter((l) => l.natureza === 'receita')))
const saldo = computed(() => receita.value - despesa.value)

const porCategoria = computed(() => {
  const map = {}
  for (const l of doMes.value) if (l.natureza === 'despesa') map[l.categoriaId] = (map[l.categoriaId] || 0) + l.valor
  const max = Math.max(...Object.values(map), 1)
  return Object.entries(map)
    .map(([id, total]) => ({ id, nome: nomeCategoria(id), cor: corCategoria(id), total, pct: Math.round((total / max) * 100) }))
    .sort((a, b) => b.total - a.total)
})
</script>

<template>
  <section>
    <div class="head">
      <div class="eyebrow">Onde vai o dinheiro</div>
      <h2>Análise</h2>
      <div class="filters">
        <button v-for="p in periodos" :key="p" class="chip" :class="{ on: p === mes }" @click="mes = p">{{ mesLabel(p) }}</button>
      </div>
    </div>

    <div class="split">
      <div class="card"><div class="lab">Receita</div><div class="val pos">{{ money(receita) }}</div></div>
      <div class="card"><div class="lab">Despesa</div><div class="val neg">{{ money(despesa) }}</div></div>
    </div>
    <div class="card" style="margin-bottom:16px"><div class="lab">Saldo do mês</div><div class="val" :class="saldo >= 0 ? 'pos' : 'neg'">{{ money(saldo) }}</div></div>

    <div class="eyebrow" style="margin-bottom:4px">Por categoria</div>
    <div v-for="c in porCategoria" :key="c.id || 'sem'" class="catrow">
      <span>{{ c.nome }}</span>
      <span class="bar"><i :style="{ width: c.pct + '%', background: c.cor }"></i></span>
      <span class="cash">{{ money(c.total) }}</span>
    </div>
    <p v-if="!porCategoria.length" class="empty">Sem despesas neste mês. Encaminhe uma fatura ou extrato pro Gmail.</p>
  </section>
</template>
