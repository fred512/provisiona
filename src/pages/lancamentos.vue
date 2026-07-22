<script setup>
import { computed, ref } from 'vue'
import { useLancamentos } from '../composables/useLancamentos'
import { useCategorias } from '../composables/useCategorias'

const { lancamentos, reclassificar } = useLancamentos()
const { categorias } = useCategorias()

const money = (v) => new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(v || 0)
const fmtData = (d) => d ? d.slice(8, 10) + '/' + d.slice(5, 7) : ''
const natLabel = (n) => ({ despesa: 'despesa', receita: 'receita', apenas_pagamento: 'só pagto', apenas_movimentacao: 'movimentação' }[n] || n)

const periodos = computed(() => ['todos', ...[...new Set(lancamentos.value.map((l) => l.periodo))].sort().reverse()])
const mes = ref('todos')
const lista = computed(() => mes.value === 'todos' ? lancamentos.value : lancamentos.value.filter((l) => l.periodo === mes.value))

async function mudar(l, e) { await reclassificar(l.id, e.target.value || null) }
</script>

<template>
  <section>
    <div class="sticky-head">
      <div class="head" style="padding-bottom:8px"><div class="eyebrow">Tudo que entrou</div><h2>Lançamentos</h2></div>
      <div class="filters" style="padding-bottom:0">
        <button v-for="p in periodos" :key="p" class="chip" :class="{ on: p === mes }" @click="mes = p">{{ p }}</button>
      </div>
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
    <p v-if="!lista.length" class="empty">Nada aqui ainda. Encaminhe um documento pro Gmail e busque na aba Pagar.</p>
  </section>
</template>
