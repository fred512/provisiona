import { ref } from 'vue'

// Cadastro central de categorias + regras de classificação. Fonte única dos
// dropdowns de categoria (origem, regra, reclassificação, análise).
const categorias = ref([])
const regras = ref([])

const catFromRow = (r) => ({ id: r.id, nome: r.nome, cor: r.cor, ordem: r.ordem })
const regraFromRow = (r) => ({ id: r.id, padrao: r.padrao, categoriaId: r.categoria_id, ordem: r.ordem })

export function useCategorias() {
  const { $supabase: supabase, $isSupabaseConfigured: isSupabaseConfigured } = useNuxtApp()

  async function loadCategorias() {
    if (!isSupabaseConfigured) return
    const { data: c } = await supabase.from('categorias').select('*').order('ordem')
    categorias.value = (c || []).map(catFromRow)
    const { data: r } = await supabase.from('regras_categoria').select('*').order('ordem')
    regras.value = (r || []).map(regraFromRow)
  }

  async function saveCategoria(cat) {
    const { data: { user } } = await supabase.auth.getUser()
    const base = { user_id: user.id, nome: cat.nome, cor: cat.cor || null, ordem: cat.ordem || 0 }
    if (cat.id) await supabase.from('categorias').update(base).eq('id', cat.id)
    else await supabase.from('categorias').insert(base)
    await loadCategorias()
  }

  async function saveRegra(reg) {
    const { data: { user } } = await supabase.auth.getUser()
    const base = { user_id: user.id, padrao: reg.padrao, categoria_id: reg.categoriaId, ordem: reg.ordem || 0 }
    if (reg.id) await supabase.from('regras_categoria').update(base).eq('id', reg.id)
    else await supabase.from('regras_categoria').insert(base)
    await loadCategorias()
  }

  async function removeRegra(id) {
    await supabase.from('regras_categoria').delete().eq('id', id)
    await loadCategorias()
  }

  // Lançamentos que usam a categoria ficam com categoria_id null (FK ON DELETE
  // SET NULL); regras dela caem junto (ON DELETE CASCADE).
  async function removeCategoria(id) {
    await supabase.from('categorias').delete().eq('id', id)
    await loadCategorias()
  }

  const nomeCategoria = (id) => categorias.value.find((c) => c.id === id)?.nome || '—'
  const corCategoria = (id) => categorias.value.find((c) => c.id === id)?.cor || '#8a978f'

  return { categorias, regras, loadCategorias, saveCategoria, saveRegra, removeRegra, removeCategoria, nomeCategoria, corCategoria }
}
