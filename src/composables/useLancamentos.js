import { ref } from 'vue'

// Lançamentos do usuário (unidade única v2). Volume F1 é pequeno → carrega tudo
// e as telas filtram por período/kind no cliente.
const lancamentos = ref([])

const fromRow = (r) => ({
  id: r.id, origemId: r.origem_id, contaId: r.conta_id,
  kind: r.kind, sentido: r.sentido, natureza: r.natureza,
  valor: Number(r.valor), data: r.data, vencimento: r.vencimento, status: r.status,
  linhaDigitavel: r.linha_digitavel, pixCopiaCola: r.pix_copia_cola,
  descricao: r.descricao, beneficiario: r.beneficiario, categoriaId: r.categoria_id, categoriaTravada: r.categoria_travada,
  periodo: r.periodo, pagamentoId: r.pagamento_id, hash: r.hash,
})

export function useLancamentos() {
  const { $supabase: supabase, $isSupabaseConfigured: isSupabaseConfigured } = useNuxtApp()

  async function loadLancamentos() {
    if (!isSupabaseConfigured) { lancamentos.value = []; return }
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) { lancamentos.value = []; return }
    const { data, error } = await supabase.from('lancamentos').select('*').order('data', { ascending: false })
    if (error) throw error
    lancamentos.value = (data || []).map(fromRow)
  }

  async function reclassificar(id, categoriaId) {
    const { error } = await supabase.from('lancamentos').update({ categoria_id: categoriaId, categoria_travada: true }).eq('id', id)
    if (error) throw error
    const i = lancamentos.value.findIndex((l) => l.id === id)
    if (i >= 0) lancamentos.value[i] = { ...lancamentos.value[i], categoriaId, categoriaTravada: true }
  }

  // Aplica uma categoria a vários lançamentos sem travar (vale como se a regra tivesse
  // classificado; a próxima leitura pode reaplicar as regras neles).
  async function aplicarCategoria(ids, categoriaId) {
    if (!ids.length) return
    const { error } = await supabase.from('lancamentos').update({ categoria_id: categoriaId }).in('id', ids)
    if (error) throw error
    const set = new Set(ids)
    lancamentos.value = lancamentos.value.map((l) => (set.has(l.id) ? { ...l, categoriaId } : l))
  }

  async function marcarPago(id) {
    await supabase.from('lancamentos').update({ status: 'pago' }).eq('id', id)
    const i = lancamentos.value.findIndex((l) => l.id === id)
    if (i >= 0) lancamentos.value[i] = { ...lancamentos.value[i], status: 'pago' }
  }

  return { lancamentos, loadLancamentos, reclassificar, aplicarCategoria, marcarPago }
}
