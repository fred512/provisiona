// Parser de linha digitável (reaproveitado da v1 sync-boletos).

const OLD_BASE = Date.UTC(1997, 9, 7)
const NEW_BASE = Date.UTC(2025, 1, 22)
const DAY = 86400000
const toIso = (ms: number) => new Date(ms).toISOString().slice(0, 10)

function mod10(digits: string) {
  let sum = 0, weight = 2
  for (let i = digits.length - 1; i >= 0; i--) {
    let part = Number(digits[i]) * weight
    if (part > 9) part = Math.floor(part / 10) + (part % 10)
    sum += part
    weight = weight === 2 ? 1 : 2
  }
  return (10 - (sum % 10)) % 10
}

function dueDateFromFactor(factor: number) {
  if (!factor) return null
  const candidates = [OLD_BASE + factor * DAY, NEW_BASE + (factor - 1000) * DAY]
  const now = Date.now()
  const plausible = candidates.filter((ms) => ms > now - 366 * DAY && ms < now + 3 * 366 * DAY)
  if (plausible.length) return toIso(plausible.sort((a, b) => Math.abs(a - now) - Math.abs(b - now))[0])
  return toIso(candidates[0])
}

export function parseBoleto(input: string) {
  const digits = String(input || '').replace(/\D/g, '')
  if (digits.length === 47) {
    const fields = [digits.slice(0, 10), digits.slice(10, 21), digits.slice(21, 32)]
    for (const field of fields) {
      if (mod10(field.slice(0, -1)) !== Number(field.slice(-1))) return null
    }
    const factor = Number(digits.slice(33, 37))
    const cents = Number(digits.slice(37))
    return { amount: cents > 0 ? cents / 100 : null, dueDate: factor > 0 ? dueDateFromFactor(factor) : null }
  }
  if (digits.length === 48 && digits[0] === '8') {
    const blocks = [digits.slice(0, 12), digits.slice(12, 24), digits.slice(24, 36), digits.slice(36, 48)]
    const barcode = blocks.map((b) => b.slice(0, 11)).join('')
    const indicator = barcode[2]
    if (['6', '7', '8', '9'].includes(indicator)) {
      const cents = Number(barcode.slice(4, 15))
      const effective = indicator === '6' || indicator === '8'
      return { amount: effective && cents > 0 ? cents / 100 : null, dueDate: null }
    }
    return { amount: null, dueDate: null }
  }
  return null
}

export function normalizeText(text: string) {
  return text
    .replace(/&#47;/g, '/').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&')
    .replace(/<[^>]+>/g, ' ')
    .replace(/[ \t]+/g, ' ')
}

function candidateLines(text: string): string[] {
  const out = new Set<string>()
  const runs = [...(text.match(/\d[\d.\s\-/]{40,90}\d/g) || []), ...(text.match(/\d{44,60}/g) || [])]
  for (const m of runs) {
    const d = m.replace(/\D/g, '')
    for (const len of [47, 48]) {
      if (d.length < len) continue
      out.add(d.slice(0, len))
      out.add(d.slice(d.length - len))
    }
  }
  return [...out]
}

function dueDateFromText(text: string): string | null {
  const m = text.match(/vencimento[:\s]*([0-3]?\d)[/.]([01]?\d)[/.](\d{4})/i)
  if (!m) return null
  const [, d, mo, y] = m
  return `${y}-${mo.padStart(2, '0')}-${d.padStart(2, '0')}`
}

// Extrai o primeiro boleto válido de um texto (corpo ou PDF já normalizado).
export function boletoFromText(raw0: string): { amount: number | null; dueDate: string | null; raw: string } | null {
  const text = normalizeText(raw0)
  const textDue = dueDateFromText(text)
  for (const raw of candidateLines(text)) {
    const p = parseBoleto(raw)
    if (p) return { amount: p.amount, dueDate: p.dueDate || textDue, raw }
  }
  return null
}
