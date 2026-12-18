import { ref } from 'vue'

// Configuração de leitura: padrões que dizem como ler cada e-mail.
const origens = ref([])

const fromRow = (r) => ({
  id: r.id, nome: r.nome, remetente: r.remetente, assuntoContem: r.assunto_contem, anexo: r.anexo,
  tipo: r.tipo, parser: r.parser, contaId: r.conta_id, categoriaDefault: r.categoria_default,
  naturezaDefault: r.natureza_default, ativo: r.ativo,
})

export function useOrigens() {
  const { $supabase: supabase, $isSupabaseConfigured: isSupabaseConfigured } = useNuxtApp()

  async function loadOrigens() {
    if (!isSupabaseConfigured) return
    const { data } = await supabase.from('origens').select('*').order('nome')
    origens.value = (data || []).map(fromRow)
  }

  async function saveOrigem(o) {
    const { data: { user } } = await supabase.auth.getUser()
    const base = {
      user_id: user.id, nome: o.nome, remetente: o.remetente || null, assunto_contem: o.assuntoContem || null,
      anexo: o.anexo || null, tipo: o.tipo, parser: o.parser, conta_id: o.contaId || null,
      categoria_default: o.categoriaDefault || null, natureza_default: o.naturezaDefault || null,
      ativo: o.ativo !== false,
    }
    if (o.id) await supabase.from('origens').update(base).eq('id', o.id)
    else await supabase.from('origens').insert(base)
    await loadOrigens()
  }

  async function removeOrigem(id) {
    await supabase.from('origens').delete().eq('id', id)
    await loadOrigens()
  }

  return { origens, loadOrigens, saveOrigem, removeOrigem }
}
