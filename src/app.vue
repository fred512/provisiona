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
      <div class="v2-actions">
        <button class="ic" :title="tema === 'dark' ? 'Modo claro' : 'Modo escuro'" @click="toggleTema">
          <svg v-if="tema === 'dark'" viewBox="0 0 24 24"><circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2M2 12h2M20 12h2M5 5l1.4 1.4M17.6 17.6L19 19M19 5l-1.4 1.4M6.4 17.6L5 19" /></svg>
          <svg v-else viewBox="0 0 24 24"><path d="M21 12.8A9 9 0 1111.2 3a7 7 0 009.8 9.8z" /></svg>
        </button>
        <img v-if="avatar" :src="avatar" class="v2-avatar" :alt="nome" referrerpolicy="no-referrer">
        <button class="ic" title="Sair" @click="sair">
          <svg viewBox="0 0 24 24"><path d="M15 4h3a2 2 0 012 2v12a2 2 0 01-2 2h-3M10 17l5-5-5-5M15 12H3" /></svg>
        </button>
      </div>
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

const tema = ref('dark')
function aplicarTema(t) {
  tema.value = t
  document.documentElement.dataset.theme = t
  try { localStorage.setItem('provisiona:tema', t) } catch { /* ignore */ }
}
function toggleTema() { aplicarTema(tema.value === 'dark' ? 'light' : 'dark') }

const avatar = computed(() => user.value?.user_metadata?.avatar_url || user.value?.user_metadata?.picture || '')
const nome = computed(() => user.value?.user_metadata?.full_name || user.value?.user_metadata?.name || user.value?.email || 'perfil')

onMounted(() => {
  aplicarTema(localStorage.getItem('provisiona:tema') || 'dark')
  init(() => carregarTudo())
})
</script>
