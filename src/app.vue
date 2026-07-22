<template>
  <div v-if="!ready" class="login"><div class="box"><p>Carregando…</p></div></div>

  <div v-else-if="!user" class="login">
    <div class="box">
      <div class="v2-brand" style="justify-content:center"><i><span></span><span></span><span></span></i> PROVISIONA</div>
      <h1>Contas em dia, cabeça livre.</h1>
      <p>Encaminhe boleto, fatura e extrato pro Gmail — o app lê, lança e analisa.</p>
      <button class="btn primary" style="width:100%" @click="entrar">Entrar com Google</button>
    </div>
  </div>

  <div v-else class="v2-shell">
    <header class="v2-top">
      <span class="v2-brand"><i><span></span><span></span><span></span></i> PROVISIONA</span>
      <button @click="sair">sair</button>
    </header>
    <main class="v2-main"><NuxtPage /></main>
    <nav class="nav">
      <NuxtLink to="/a-pagar"><svg viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="16" rx="2" /><path d="M3 9h18M8 3v4M16 3v4" /></svg>Pagar</NuxtLink>
      <NuxtLink to="/analise"><svg viewBox="0 0 24 24"><path d="M4 20V10M10 20V4M16 20v-7M22 20H2" /></svg>Análise</NuxtLink>
      <NuxtLink to="/lancamentos"><svg viewBox="0 0 24 24"><path d="M4 6h16M4 12h16M4 18h10" /></svg>Lançar</NuxtLink>
      <NuxtLink to="/config-leitura"><svg viewBox="0 0 24 24"><path d="M4 4h7v7H4zM13 13h7v7h-7zM17 4a3 3 0 100 6 3 3 0 000-6zM7 17a3 3 0 100-6" /></svg>Fontes</NuxtLink>
      <NuxtLink to="/categorias"><svg viewBox="0 0 24 24"><path d="M3 7h18M3 12h18M3 17h18" /><circle cx="7" cy="7" r="1.4" /><circle cx="11" cy="12" r="1.4" /><circle cx="15" cy="17" r="1.4" /></svg>Categorias</NuxtLink>
    </nav>
  </div>
</template>

<script setup>
import { useAuth } from './composables/useAuth'
import { useLancamentos } from './composables/useLancamentos'
import { useCategorias } from './composables/useCategorias'
import { useOrigens } from './composables/useOrigens'
import { useContas } from './composables/useContas'

const { user, ready, init, signInWithGoogle, signOut } = useAuth()
const { loadLancamentos } = useLancamentos()
const { loadCategorias } = useCategorias()
const { loadOrigens } = useOrigens()
const { loadContas } = useContas()

async function carregarTudo() {
  await Promise.all([loadCategorias(), loadContas(), loadOrigens(), loadLancamentos()]).catch(() => {})
}

async function entrar() {
  try { await signInWithGoogle() } catch (e) { alert(e.message) }
}
async function sair() {
  try { await signOut(); location.reload() } catch (e) { alert(e.message) }
}

onMounted(() => init(() => carregarTudo()))
</script>
