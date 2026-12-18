// Parser de linha digitável: usa o mesmo módulo validado da sync-boletos
// (dígitos verificadores, janela de vencimento e teto de valor).
import {
  candidateLines, dueDateFromText, isPlausibleAmount, isPlausibleDueDate, parseBoleto,
} from '../sync-boletos/boleto.ts'

export { parseBoleto }

export function normalizeText(text: string) {
  return text
    .replace(/&#47;/g, '/').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&')
    .replace(/<[^>]+>/g, ' ')
    .replace(/[ \t]+/g, ' ')
}

// Extrai o primeiro boleto válido e plausível de um texto (corpo ou PDF).
export function boletoFromText(raw0: string): { amount: number | null; dueDate: string | null; raw: string } | null {
  const text = normalizeText(raw0)
  const textDue = dueDateFromText(text)
  for (const raw of candidateLines(text)) {
    const p = parseBoleto(raw)
    if (!p || !isPlausibleAmount(p.amount)) continue
    const dueDate = p.dueDate || textDue
    if (dueDate && !isPlausibleDueDate(dueDate)) continue
    return { amount: p.amount, dueDate, raw }
  }
  return null
}
