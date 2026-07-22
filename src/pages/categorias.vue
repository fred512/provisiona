<script setup>
import { reactive } from 'vue'
import { useCategorias } from '../composables/useCategorias'

const { categorias, regras, saveCategoria, saveRegra, removeRegra, nomeCategoria } = useCategorias()

const catForm = reactive({ nome: '', cor: '#c7f04a' })
const regForm = reactive({ padrao: '', categoriaId: '', ordem: 10 })

async function addCat() {
  if (!catForm.nome) return
  await saveCategoria({ nome: catForm.nome, cor: catForm.cor, ordem: categorias.value.length + 1 })
  catForm.nome = ''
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

    <div class="eyebrow" style="margin-bottom:8px">Categorias</div>
    <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:12px">
      <span v-for="c in categorias" :key="c.id" class="tag" :style="{ color: c.cor, borderLeft: `3px solid ${c.cor}` }">{{ c.nome }}</span>
    </div>
    <div style="display:flex;gap:8px;margin-bottom:24px">
      <input v-model="catForm.nome" style="flex:1" placeholder="Nova categoria">
      <input v-model="catForm.cor" type="color" style="width:46px;padding:2px">
      <button class="btn primary" @click="addCat">+</button>
    </div>

    <div class="eyebrow" style="margin-bottom:8px">Regras · palavra-chave → categoria</div>
    <div v-for="r in regras" :key="r.id" class="lz">
      <span class="d" style="width:auto;flex:1;font-family:var(--mono);font-size:12px">{{ r.padrao }}</span>
      <span class="v" style="font-family:var(--sans);font-size:12.5px">→ {{ nomeCategoria(r.categoriaId) }}</span>
      <button class="btn" style="padding:6px 10px" @click="removeRegra(r.id)">×</button>
    </div>

    <div class="field" style="margin-top:16px"><label>Nova regra (regex/palavras)</label>
      <input v-model="regForm.padrao" placeholder="drogaria|farmacia|drogasil">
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
