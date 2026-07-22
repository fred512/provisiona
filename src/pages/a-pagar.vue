<script setup>
import { computed } from 'vue'
import { useLancamentos } from '../composables/useLancamentos'

const { lancamentos, marcarPago } = useLancamentos()
const money = (v) => new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(v || 0)
const pagar = computed(() => lancamentos.value
  .filter((l) => l.kind === 'pagamento' && l.status !== 'pago')
  .sort((a, b) => (a.vencimento || '').localeCompare(b.vencimento || '')))
const total = computed(() => pagar.value.reduce((s, l) => s + l.valor, 0))

const diasAte = (d) => d ? Math.round((Date.parse(d + 'T00:00:00Z') - Date.parse(new Date().toISOString().slice(0, 10) + 'T00:00:00Z')) / 86400000) : null
const urg = (l) => {
  const n = diasAte(l.vencimento)
  if (n === null) return { cls: 'far', txt: '—' }
  if (n < 0) return { cls: 'over', txt: `${-n}d atrás` }
  if (n <= 3) return { cls: 'soon', txt: `vence em ${n}d` }
  return { cls: 'far', txt: `vence em ${n}d` }
}
const dia = (d) => d ? d.slice(8, 10) : '--'
const mesAbrev = (d) => d ? new Intl.DateTimeFormat('pt-BR', { month: 'short', timeZone: 'UTC' }).format(new Date(d + 'T12:00:00Z')).replace('.', '').toUpperCase() : ''

async function copiar(l) {
  const code = l.pixCopiaCola || l.linhaDigitavel
  if (code) { await navigator.clipboard.writeText(code); alert('Código copiado — cole no banco.') }
}
</script>

<template>
  <section>
    <div class="head">
      <div class="eyebrow">Compromissos</div>
      <h2>A pagar</h2>
      <div class="kpi">{{ money(total) }}</div>
    </div>

    <div v-for="l in pagar" :key="l.id" class="row">
      <div class="date"><b>{{ dia(l.vencimento) }}</b><span>{{ mesAbrev(l.vencimento) }}</span></div>
      <div class="t"><strong>{{ l.descricao }}</strong><small>{{ l.natureza === 'apenas_pagamento' ? 'fatura' : 'boleto' }}</small></div>
      <div class="amt">{{ money(l.valor) }}</div>
      <div class="rowfoot">
        <span class="pill" :class="urg(l).cls">{{ urg(l).txt }}</span>
        <span style="display:flex;gap:8px">
          <button class="copy" :disabled="!l.pixCopiaCola && !l.linhaDigitavel" @click="copiar(l)">copiar</button>
          <button class="copy ghost" @click="marcarPago(l.id)">paguei</button>
        </span>
      </div>
    </div>
    <p v-if="!pagar.length" class="empty">Nenhuma conta a pagar. Encaminhe um boleto pro Gmail.</p>
  </section>
</template>
