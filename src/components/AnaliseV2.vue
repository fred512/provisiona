<script setup>
import { computed, reactive, ref, watchEffect } from 'vue'
import { useQuasar } from 'quasar'
import { descricaoGenerica } from '../utils/extrato'
import { pagamentosDeFaturaLida } from '../utils/faturas'
import { useLancamentos } from '../composables/useLancamentos'
import { useCategorias } from '../composables/useCategorias'
import { useOrigens } from '../composables/useOrigens'
import { useBills } from '../composables/useBills'
import { useTemplates } from '../composables/useTemplates'

const { lancamentos, reclassificar, aplicarCategoria } = useLancamentos()
const { categorias, saveRegra, nomeCategoria, corCategoria } = useCategorias()
const { origens } = useOrigens()
const { bills } = useBills()
const { templates } = useTemplates()

// Débito que quitou uma conta cadastrada: mostra o título do modelo (ou da conta)
// no lugar do texto do extrato. O vínculo é gravado pela conferência da ingest.
const tituloPorHash = computed(() => {
  const modelo = new Map(templates.value.map((t) => [t.id, t.title]))
  return new Map(bills.value.filter((b) => b.paidLancamentoHash).map((b) => [b.paidLancamentoHash, modelo.get(b.templateId) || b.title]))
})
const tituloConta = (l) => (l.hash && tituloPorHash.value.get(l.hash)) || ''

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
const faturasPagas = computed(() => pagamentosDeFaturaLida(lancamentos.value, origens.value))
const despesas = computed(() => doPeriodo.value.filter((l) => l.natureza === 'despesa' && !faturasPagas.value.has(l.id)))
const foraDoTotal = computed(() => soma(doPeriodo.value.filter((l) => faturasPagas.value.has(l.id))))
const despesa = computed(() => soma(despesas.value))
const receita = computed(() => soma(doPeriodo.value.filter((l) => l.natureza === 'receita')))
const saldo = computed(() => receita.value - despesa.value)

const porCategoria = computed(() => {
  const map = {}
  for (const l of despesas.value) map[l.categoriaId || ''] = (map[l.categoriaId || ''] || 0) + l.valor
  const total = despesa.value || 1
  const max = Math.max(...Object.values(map), 1)
  return Object.entries(map)
    .map(([id, v]) => ({ id, nome: id ? nomeCategoria(id) : 'Sem categoria', cor: corCategoria(id), total: v, pct: Math.round((v / total) * 100), bar: Math.max(0, Math.round((v / max) * 100)) }))
    .sort((a, b) => b.total - a.total)
})

const top5 = computed(() => [...despesas.value].sort((a, b) => b.valor - a.valor).slice(0, 5))
const topMax = computed(() => Math.max(...top5.value.map((l) => l.valor), 1))

// Detalhe de uma categoria: lista as despesas dela no filtro atual, maiores primeiro,
// com seletor para reclassificar (trava a categoria) e opção de criar regra.
const aberta = ref(null)
const $q = useQuasar()
const avisar = (message) => $q.notify({ color: 'dark', message, timeout: 6000 })
const alternar = (id) => { aberta.value = aberta.value === id ? null : id }
const itensDaCategoria = (id) => despesas.value.filter((l) => (l.categoriaId || '') === id).sort((a, b) => b.valor - a.valor)
const nomeOrigem = (id) => origens.value.find((o) => o.id === id)?.nome || ''
const escapeRe = (t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

async function mudar(l, e) {
  const catId = e.target.value || null
  const nome = tituloConta(l) || l.descricao
  const soEsta = (motivo) => avisar(`"${nome}" → ${nomeCategoria(catId)}. ${motivo}`)
  try {
    await reclassificar(l.id, catId)
    if (!catId) return
    const chave = (l.beneficiario || l.descricao || '').trim()
    if (tituloConta(l)) return soEsta('Mudou só este pagamento, porque ele está ligado a uma conta cadastrada.')
    if (descricaoGenerica(chave)) return soEsta(`Mudou só esta despesa: "${chave}" não diz quem recebeu, e uma regra pegaria outras sem relação.`)
    const texto = window.prompt(`Aplicar "${nomeCategoria(catId)}" também às parecidas e criar regra?\nEncurte o texto para pegar mais casos (ex.: "UBER") ou cancele:`, chave)
    if (!texto || !texto.trim()) return soEsta('Mudou só esta despesa.')
    if (descricaoGenerica(texto)) return soEsta(`Regra não criada: "${texto.trim()}" é genérico e pegaria despesas sem relação.`)
    const padrao = escapeRe(texto.trim())
    await saveRegra({ padrao, categoriaId: catId, ordem: 0 })
    const re = new RegExp(padrao, 'i')
    const ids = lancamentos.value
      .filter((x) => x.id !== l.id && !x.categoriaTravada && x.categoriaId !== catId && re.test(`${x.descricao || ''} ${x.beneficiario || ''}`))
      .map((x) => x.id)
    await aplicarCategoria(ids, catId)
    avisar(`Regra criada: "${texto.trim()}" → ${nomeCategoria(catId)}. ${ids.length === 1 ? '1 parecida também mudou' : `${ids.length} parecidas também mudaram`}.`)
  } catch (err) {
    avisar(`Não deu para salvar: ${err.message}`)
  }
}

// Com quem/onde mais gasta (beneficiário do extrato; lojista da fatura no fallback).
const porBeneficiario = computed(() => {
  const map = {}
  for (const l of despesas.value) {
    const titulo = tituloConta(l)
    const original = (l.beneficiario || l.descricao || '—').trim() || '—'
    const g = (map[titulo || original] ??= { total: 0, originais: new Set() })
    g.total += l.valor
    if (titulo) g.originais.add(original)
  }
  const arr = Object.entries(map).map(([nome, g]) => ({ nome, total: g.total, original: [...g.originais].join(' · ') })).sort((a, b) => b.total - a.total).slice(0, 8)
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

    <div class="split" style="grid-template-columns:repeat(auto-fit,minmax(140px,1fr))">
      <div class="card"><div class="lab">Despesa</div><div class="val neg" style="font-size:15px">{{ money(despesa) }}</div></div>
      <div class="card"><div class="lab">Receita</div><div class="val pos" style="font-size:15px">{{ money(receita) }}</div></div>
      <div class="card"><div class="lab">Saldo</div><div class="val" :class="saldo >= 0 ? 'pos' : 'neg'" style="font-size:15px">{{ money(saldo) }}</div></div>
    </div>
    <div class="subline" style="margin:-2px 0 18px">{{ doPeriodo.length }} lançamentos no período<template v-if="foraDoTotal">. Fora do total: {{ money(foraDoTotal) }} em pagamentos de fatura, porque as compras do cartão já estão somadas.</template></div>

    <div class="eyebrow" style="margin-bottom:6px">Despesa por categoria</div>
    <p class="subline" style="margin:-2px 0 6px">Toque numa categoria para ver e reclassificar as despesas dela.</p>
    <template v-for="c in porCategoria" :key="c.id || 'sem'">
      <button type="button" class="catrow catbtn" :aria-expanded="aberta === c.id" @click="alternar(c.id)">
        <span>{{ aberta === c.id ? '▾' : '▸' }} {{ c.nome }}</span>
        <span class="bar"><i :style="{ width: c.bar + '%', '--cor': c.cor }"></i></span>
        <span class="cash">{{ money(c.total) }} · {{ c.pct }}%</span>
      </button>
      <div v-if="aberta === c.id" class="catdet">
        <div v-for="l in itensDaCategoria(c.id)" :key="l.id" class="lz">
          <span class="d">{{ fmtData(l.data) }}</span>
          <div class="desc">
            <strong>{{ tituloConta(l) || l.descricao }}</strong>
            <small><template v-if="tituloConta(l)">{{ l.descricao }} · </template>{{ nomeOrigem(l.origemId) }}<template v-if="l.categoriaTravada"> · ajustada por você</template></small>
            <select :value="l.categoriaId || ''" :aria-label="`Categoria de ${tituloConta(l) || l.descricao}`" @change="mudar(l, $event)">
              <option value="">— sem categoria —</option>
              <option v-for="cat in categorias" :key="cat.id" :value="cat.id">{{ cat.nome }}</option>
            </select>
          </div>
          <span class="v">{{ money(l.valor) }}</span>
        </div>
      </div>
    </template>
    <p v-if="!porCategoria.length" class="empty">Sem despesas no período.</p>

    <template v-if="top5.length">
      <div class="eyebrow" style="margin:22px 0 8px">Top 5 maiores despesas</div>
      <div v-for="(l, i) in top5" :key="l.id" class="catrow" style="grid-template-columns:20px 1fr auto">
        <b style="font-family:var(--mono);color:var(--accent-text);font-size:12px">{{ i + 1 }}</b>
        <div style="min-width:0">
          <div style="font-size:12.5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">{{ tituloConta(l) || l.descricao }}</div>
          <span class="bar" style="margin-top:5px"><i :style="{ width: Math.round(l.valor / topMax * 100) + '%', '--cor': 'var(--accent)' }"></i></span>
          <small style="color:var(--faint);font-size:10px">{{ fmtData(l.data) }}<template v-if="tituloConta(l)"> · {{ l.descricao }}</template></small>
        </div>
        <span class="cash">{{ money(l.valor) }}</span>
      </div>
    </template>

    <template v-if="porBeneficiario.length">
      <div class="eyebrow" style="margin:22px 0 8px">Top beneficiários</div>
      <div v-for="(b, i) in porBeneficiario" :key="b.nome" class="catrow" style="grid-template-columns:20px 1fr auto">
        <b style="font-family:var(--mono);color:var(--accent-text);font-size:12px">{{ i + 1 }}</b>
        <div style="min-width:0">
          <div style="font-size:12.5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">{{ b.nome }}</div>
          <span class="bar" style="margin-top:5px"><i :style="{ width: b.bar + '%', '--cor': 'var(--blue)' }"></i></span>
          <small v-if="b.original" style="color:var(--faint);font-size:10px">{{ b.original }}</small>
        </div>
        <span class="cash">{{ money(b.total) }}</span>
      </div>
    </template>
  </section>
</template>
