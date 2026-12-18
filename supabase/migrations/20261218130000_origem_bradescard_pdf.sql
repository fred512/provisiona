-- Fonte para a "Fatura mensal" do Bradescard baixada do app e enviada ao próprio
-- Gmail com assunto "Fatura bradescard". Usa a mesma conta e padrões da fonte
-- "Amazon Card" de cada usuário. Idempotente.
insert into public.origens (user_id, nome, remetente, assunto_contem, anexo, tipo, parser, conta_id, categoria_default, natureza_default, ativo)
select o.user_id, 'Bradescard (fatura PDF)', null, 'Fatura bradescard', 'pdf', 'fatura_cartao', 'bradesco_pdf', o.conta_id, o.categoria_default, o.natureza_default, true
from public.origens o
where o.nome = 'Amazon Card'
  and not exists (select 1 from public.origens x where x.user_id = o.user_id and x.nome = 'Bradescard (fatura PDF)');
