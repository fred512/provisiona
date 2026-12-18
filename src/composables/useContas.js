import { ref } from 'vue'

const contas = ref([])
const fromRow = (r) => ({ id: r.id, nome: r.nome, tipo: r.tipo })

export function useContas() {
  const { $supabase: supabase, $isSupabaseConfigured: isSupabaseConfigured } = useNuxtApp()

  async function loadContas() {
    if (!isSupabaseConfigured) return
    const { data } = await supabase.from('contas').select('*').order('nome')
    contas.value = (data || []).map(fromRow)
  }

  async function saveConta(conta) {
    const { data: { user } } = await supabase.auth.getUser()
    const base = { user_id: user.id, nome: conta.nome, tipo: conta.tipo || 'corrente' }
    if (conta.id) await supabase.from('contas').update(base).eq('id', conta.id)
    else await supabase.from('contas').insert(base)
    await loadContas()
  }

  return { contas, loadContas, saveConta }
}
