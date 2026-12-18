// Camada Gmail + PDF (reaproveitada da v1 sync-boletos).
import { extractText, getDocumentProxy } from 'https://esm.sh/unpdf@0.12.1'

export const b64urlToBytes = (data: string) => {
  const b64 = data.replace(/-/g, '+').replace(/_/g, '/')
  const bin = atob(b64)
  const bytes = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
  return bytes
}
export const bytesToText = (bytes: Uint8Array) => new TextDecoder().decode(bytes)

export async function googleAccessToken(refreshToken: string, clientId: string, clientSecret: string) {
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: clientId, client_secret: clientSecret, refresh_token: refreshToken, grant_type: 'refresh_token' }),
  })
  if (!res.ok) throw new Error(`google token: ${res.status} ${await res.text()}`)
  return (await res.json()).access_token as string
}

export async function gmail(path: string, token: string) {
  const res = await fetch(`https://gmail.googleapis.com/gmail/v1/users/me/${path}`, {
    headers: { Authorization: `Bearer ${token}` },
  })
  if (!res.ok) throw new Error(`gmail ${res.status}: ${(await res.text()).slice(0, 400)}`)
  return res.json()
}

export type Attach = { attachmentId: string; name: string }
export type Parts = { bodies: string[]; pdfs: Attach[]; csvs: Attach[] }

// Detecta PDF e CSV por mime OU extensão do nome — o "Lançamentos" do Bradesco
// chega como application/octet-stream, então mime sozinho não basta.
export function walkParts(part: any, acc: Parts) {
  if (!part) return
  const mime = part.mimeType || ''
  const name = (part.filename || '').toLowerCase()
  if ((mime === 'text/plain' || mime === 'text/html') && part.body?.data) {
    acc.bodies.push(bytesToText(b64urlToBytes(part.body.data)))
  }
  if ((mime === 'application/pdf' || name.endsWith('.pdf')) && part.body?.attachmentId) {
    acc.pdfs.push({ attachmentId: part.body.attachmentId, name })
  }
  if ((mime === 'text/csv' || mime === 'application/csv' || name.endsWith('.csv')) && part.body?.attachmentId) {
    acc.csvs.push({ attachmentId: part.body.attachmentId, name })
  }
  for (const p of part.parts || []) walkParts(p, acc)
}

export async function pdfText(bytes: Uint8Array): Promise<string> {
  try {
    const pdf = await getDocumentProxy(bytes)
    const { text } = await extractText(pdf, { mergePages: true })
    try { await (pdf as any).destroy?.() } catch { /* noop */ }
    return Array.isArray(text) ? text.join('\n') : text
  } catch {
    return ''
  }
}

// Filtro de assunto: todas as palavras (>=3 letras) como AND → subject:(a b c).
export function subjectQuery(assuntoContem: string): string {
  return (assuntoContem || '').split(/[^\p{L}\p{N}]+/u).filter((w) => w.length >= 3).join(' ')
}
