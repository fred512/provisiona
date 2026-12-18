import { ref } from 'vue'

// Transações itemizadas das faturas de cartão, do período carregado no relatório.
// Escritas pela Edge Function sync-boletos; lidas aqui via RLS (só as do usuário).
const transactions = ref([])
const loadedPeriod = ref(null)

const fromRow = (row) => ({
  id: row.id,
  templateId: row.template_id,
  period: row.period,
  txDate: row.tx_date,
  description: row.description,
  amount: Number(row.amount),
  category: row.category,
  source: row.source,
})

export function useCardTransactions() {
  const { $supabase: supabase, $isSupabaseConfigured: isSupabaseConfigured } = useNuxtApp()

  async function loadCardTransactions(period) {
    if (!isSupabaseConfigured || !period) { transactions.value = []; loadedPeriod.value = period; return }
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) { transactions.value = []; return }
    const { data, error } = await supabase.from('card_transactions').select('*').eq('period', period)
    if (error) throw error
    transactions.value = (data || []).map(fromRow)
    loadedPeriod.value = period
  }

  return { cardTransactions: transactions, loadedPeriod, loadCardTransactions }
}
