<script setup>
import { reactive } from 'vue'
import { useCategorias } from '../composables/useCategorias'
import { useLancamentos } from '../composables/useLancamentos'

const { categorias, regras, saveCategoria, saveRegra, removeRegra, removeCategoria, nomeCategoria } = useCategorias()
const { lancamentos } = useLancamentos()

const usoCategoria = (id) => lancamentos.value.filter((l) => l.categoriaId === id).length
async function excluirCat() {
  if (!catForm.id) return
  const n = usoCategoria(catForm.id)
  const msg = n
    ? `Excluir "${catForm.nome}"? ${n} lançamento(s) ficam sem categoria.`
    : `Excluir "${catForm.nome}"?`
  if (!confirm(msg)) return
  await removeCategoria(catForm.id)
  novaCat()
}

const catForm = reactive({ id: null, nome: '', cor: '#c7f04a', ordem: 0 })
const regForm = reactive({ padrao: '', categoriaId: '', ordem: 10 })

function editCat(c) { Object.assign(catForm, { id: c.id, nome: c.nome, cor: c.cor || '#c7f04a', ordem: c.ordem || 0 }) }
function novaCat() { Object.assign(catForm, { id: null, nome: '', cor: '#c7f04a', ordem: categorias.value.length + 1 }) }
async function salvarCat() {
  if (!catForm.nome) return
  await saveCategoria({ id: catForm.id, nome: catForm.nome, cor: catForm.cor, ordem: catForm.ordem || categorias.value.length + 1 })
  novaCat()
}

async function addReg() {
  if (!regForm.padrao || !regForm.categoriaId) return
  await saveRegra({ padrao: regForm.padrao, categoriaId: regForm.categoriaId, ordem: Number(regForm.ordem) || 10 })
  regForm.padrao = ''
}
</script>

<template>
  <section>
    <div class="head"><div class="eyebrow">Cadastro único</div><h2>Categorias &amp; regras</h2></div>

    <div class="eyebrow" style="margin-bottom:8px">Categorias · toque para editar</div>
    <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:12px">
      <button
        v-for="c in categorias" :key="c.id" class="tag"
        :style="{ color: c.cor, border: '0', borderLeft: `3px solid ${c.cor}`, cursor: 'pointer', outline: catForm.id === c.id ? '1px solid var(--acid)' : 'none' }"
        @click="editCat(c)"
      >{{ c.nome }}</button>
    </div>
    <div style="display:flex;gap:8px;margin-bottom:6px">
      <input v-model="catForm.nome" style="flex:1" :placeholder="catForm.id ? 'Editar nome' : 'Nova categoria'">
      <input v-model="catForm.cor" type="color" style="width:46px;padding:2px" title="cor">
      <button class="btn primary" @click="salvarCat">{{ catForm.id ? 'Salvar' : '+' }}</button>
    </div>
    <div v-if="catForm.id" style="margin-bottom:22px;display:flex;gap:8px">
      <button class="btn" @click="novaCat">cancelar</button>
      <button class="btn" style="color:var(--danger);border-color:var(--danger)" @click="excluirCat">Excluir</button>
    </div>
    <div v-else style="height:16px"></div>

    <div class="eyebrow" style="margin-bottom:8px">Regras · palavra-chave → categoria</div>
    <div v-for="r in regras" :key="r.id" class="lz">
      <span class="d" style="width:auto;flex:1;font-family:var(--mono);font-size:12px">{{ r.padrao }}</span>
      <span class="v" style="font-family:var(--sans);font-size:12.5px">→ {{ nomeCategoria(r.categoriaId) }}</span>
      <button class="btn" style="padding:6px 10px" @click="removeRegra(r.id)">×</button>
    </div>

    <div class="field" style="margin-top:16px"><label>Nova regra (regex/palavras)</label>
      <input v-model="regForm.padrao" placeholder="souza eventos">
    </div>
    <div style="display:flex;gap:8px">
      <select v-model="regForm.categoriaId" style="flex:1">
        <option value="">— categoria —</option>
        <option v-for="c in categorias" :key="c.id" :value="c.id">{{ c.nome }}</option>
      </select>
      <button class="btn primary" @click="addReg">Adicionar</button>
    </div>
  </section>
</template>
