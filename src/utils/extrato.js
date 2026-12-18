// Texto genérico do banco ("PAG BOLETO", "DEB PIX CH"): não diz quem recebeu, então uma
// regra com ele pegaria pagamentos sem relação entre si.
const PALAVRAS = new Set(('PAG PAGO PAGTO PAGAMENTO PG BOLETO DEB DEBITO CRED CREDITO CRE CR AUT AUTOMATICO ' +
  'PIX ENVIO ENV ENVIADO ENVIADA RECEBIDO RECEBIDA EFETUADO EFETUADA REALIZADO REALIZADA CH QE QR QRD CODE E ' +
  'TED DOC TEV TRANSF TRANSFERENCIA SALDO ANTERIOR DIA COMPRA CARTAO CONTA NO NA DE DA DO PELO PELA PARA POR').split(' '))
const FRASES = ['PAG BOLETO', 'PAGAMENTO DE BOLETO', 'DEB PIX CH', 'CRED PIX', 'ENVIO PIX', 'PIX ENVIADO', 'PIX RECEBIDO', 'TED', 'DOC', 'TRANSFERENCIA ENVIADA', 'TRANSFERENCIA RECEBIDA', 'SALDO ANTERIOR', 'COMPRA NO DEBITO']

export function descricaoGenerica(texto) {
  const t = String(texto || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().trim()
  const palavras = t.match(/[A-Z0-9]+/g) || []
  // Só palavras de banco, ou um pedaço delas ("BOL", "PIX").
  return palavras.every((p) => PALAVRAS.has(p)) || FRASES.some((f) => f.includes(t))
}
