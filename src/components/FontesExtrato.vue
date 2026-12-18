<script setup>
import { reactive } from 'vue'
import { useOrigens } from '../composables/useOrigens'
import { useContas } from '../composables/useContas'
import { useCategorias } from '../composables/useCategorias'

const { origens, saveOrigem, removeOrigem } = useOrigens()
const { contas } = useContas()
const { categorias, nomeCategoria } = useCategorias()

const blank = () => ({ id: null, nome: '', remetente: '', assuntoContem: '', anexo: 'pdf', tipo: 'boleto', parser: 'boleto_generico', contaId: '', categoriaDefault: '', naturezaDefault: 'despesa', ativo: true })
const form = reactive(blank())
const novo = () => Object.assign(form, blank())
const editar = (o) => Object.assign(form, { ...o })
async function salvar() { if (form.nome) { await saveOrigem({ ...form }); novo() } }
async function excluir(o) { if (confirm('Excluir esta fonte?')) { await removeOrigem(o.id); novo() } }
</script>

<template>
  <section>
    <div class="head"><div class="eyebrow">Como ler cada e-mail</div><h2>Fontes</h2></div>

    <div v-for="o in origens" :key="o.id" class="src">
      <div class="nm">{{ o.nome }}</div>
      <div style="display:flex;gap:10px;align-items:center">
        <span class="dot" :class="{ off: !o.ativo }"></span>
        <button class="btn" @click="editar(o)">editar</button>
      </div>
      <div class="meta">
        <span class="tag">{{ o.remetente || 'qualquer remetente' }}</span>
        <span v-if="o.assuntoContem" class="tag">assunto: {{ o.assuntoContem }}</span>
        <span class="tag">{{ o.anexo }}</span>
        <span class="tag">{{ o.tipo }}</span>
        <span v-if="o.categoriaDefault" class="tag">→ {{ nomeCategoria(o.categoriaDefault) }}</span>
      </div>
    </div>
    <p v-if="!origens.length" class="empty">Nenhuma fonte. Cadastre abaixo.</p>

    <h3 style="font-size:14px;margin:24px 0 12px">{{ form.id ? 'Editar' : 'Nova' }} fonte</h3>
    <div class="field"><label>Nome</label><input v-model="form.nome" placeholder="Conta de Luz EDP"></div>
    <div class="field"><label>Remetente contém</label><input v-model="form.remetente" placeholder="edp"></div>
    <div class="field"><label>Assunto contém</label><input v-model="form.assuntoContem" placeholder="Extrato fatura"></div>
    <div class="field"><label>Anexo</label>
      <select v-model="form.anexo"><option>pdf</option><option>csv</option><option>ofx</option><option value="qualquer">qualquer</option></select>
    </div>
    <div class="field"><label>Tipo</label>
      <select v-model="form.tipo"><option value="boleto">boleto</option><option value="fatura_cartao">fatura de cartão</option><option value="extrato_conta">extrato de conta</option><option value="outro">outro</option></select>
    </div>
    <div class="field"><label>Parser</label><input v-model="form.parser" placeholder="boleto_generico · nubank_csv_cartao · bradesco_pdf"></div>
    <div class="field"><label>Conta</label>
      <select v-model="form.contaId"><option value="">—</option><option v-for="c in contas" :key="c.id" :value="c.id">{{ c.nome }}</option></select>
    </div>
    <div class="field"><label>Categoria padrão (do cadastro)</label>
      <select v-model="form.categoriaDefault"><option value="">—</option><option v-for="c in categorias" :key="c.id" :value="c.id">{{ c.nome }}</option></select>
    </div>
    <div class="field"><label>Natureza padrão</label>
      <select v-model="form.naturezaDefault"><option>despesa</option><option>receita</option><option>apenas_pagamento</option><option>apenas_movimentacao</option></select>
    </div>
    <div class="field"><label>Ativo</label>
      <select v-model="form.ativo"><option :value="true">sim</option><option :value="false">não</option></select>
    </div>
    <div style="display:flex;gap:8px;margin-top:6px">
      <button class="btn primary" @click="salvar">Salvar</button>
      <button v-if="form.id" class="btn" @click="excluir(form)">Excluir</button>
      <button class="btn" @click="novo">Limpar</button>
    </div>
  </section>
</template>
