-- Seed v2 do usuário de teste: categorias, regras, contas, origens reais.
-- Idempotente: só roda se ainda não houver origens pro usuário.
do $$
declare u uuid := 'e55d5628-6c43-4f62-bea5-bfb8d89bb76a';
begin
  if exists (select 1 from origens where user_id = u) then return; end if;

  insert into categorias (user_id, nome, cor, ordem) values
    (u,'Alimentação','#78d8a2',1),
    (u,'Saúde','#e5674e',2),
    (u,'Transporte','#f0a868',3),
    (u,'Assinaturas','#b7a8ef',4),
    (u,'Contas','#7fb0e6',5),
    (u,'Compras','#c7f04a',6);

  insert into regras_categoria (user_id, padrao, categoria_id, ordem)
  select u, v.p, (select id from categorias where user_id = u and nome = v.c), v.o
  from (values
    ('drogaria|drogasil|farm[aá]cia|pacheco|panvel','Saúde',1),
    ('\buber|\b99 ?(ride|app|pop|taxi|tecnologia)\b|\bauto ?posto|\bposto\b|\bshell\b|ipiranga|petrobras|br mania|gasolina|etanol|combust[ií]vel|cabify|estacionamento|ped[aá]gio','Transporte',2),
    ('kindle|prime|spotify|netflix|hbo|google one|microsoft|assinatura','Assinaturas',3),
    ('energia|edp|vivo|claro|telefone|iptu|condom','Contas',4),
    ('carone|extrabom|mercad|padaria|restaurante|boteco|ifood|cacau','Alimentação',5),
    ('.*','Compras',999)
  ) as v(p,c,o);

  insert into contas (user_id, nome, tipo) values
    (u,'Nubank','corrente'),
    (u,'Caixa','corrente');

  insert into origens (user_id, nome, remetente, assunto_contem, anexo, tipo, parser, categoria_default, natureza_default, ativo) values
    (u,'Conta de Luz EDP','edp','','pdf','boleto','boleto_generico',
       (select id from categorias where user_id = u and nome = 'Contas'),'despesa',true),
    (u,'Nubank cartão','todomundo@nubank.com.br','Extrato fatura','csv','fatura_cartao','nubank_csv_cartao',null,'apenas_pagamento',true),
    (u,'Amazon Card','appcartoesbradesco@bradesco.com.br','Lançamentos','pdf','fatura_cartao','bradesco_pdf',null,'apenas_pagamento',true);
end $$;
