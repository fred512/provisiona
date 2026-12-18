-- Cadastro padrão de categorias, regras, contas e fontes de leitura de extratos
-- para um usuário. Idempotente: só cria o que ainda não existe (por nome).
-- Uso (SQL editor, como admin): select public.provisiona_seed_extratos('<user_id>');
create or replace function public.provisiona_seed_extratos(u uuid) returns text
language plpgsql security definer set search_path = public as $$
declare
  c record;
  cat_id uuid;
  nubank_id uuid;
  caixa_id uuid;
begin
  for c in select * from (values
    ('Alimentação','#78d8a2',1), ('Mercado','#9bd36a',2), ('Transporte','#f0a868',3),
    ('Saúde','#e5674e',4), ('Moradia','#7fb0e6',5), ('Contas','#6c9bd2',6),
    ('Educação','#f47230',7), ('Assinaturas','#b7a8ef',8), ('Lazer','#ee7fac',9),
    ('Compras','#c7f04a',10), ('Outros','#8a7f72',99)
  ) as v(nome, cor, ordem) loop
    if not exists (select 1 from categorias where user_id = u and lower(nome) = lower(c.nome)) then
      insert into categorias (user_id, nome, cor, ordem) values (u, c.nome, c.cor, c.ordem);
    end if;
  end loop;

  for c in select * from (values
    ('\buber|\b99 ?(ride|app|pop|taxi|tecnologia)\b|\bauto ?posto|\bposto\b|\bshell\b|ipiranga|petrobras|br mania|gasolina|etanol|combust[ií]vel|cabify|estacionamento|allpark|ped[aá]gio', 'Transporte', 1),
    ('drogaria|drogasil|farm[aá]cia|pacheco|panvel|hospital|cl[ií]nica|laborat|ilhamed', 'Saúde', 2),
    ('netflix|spotify|hbo|disney|prime video|kindle|google one|google cloud|microsoft|openai|chatgpt|youtube|assinatura', 'Assinaturas', 3),
    ('alura|udemy|curso|mensalidade|uvv', 'Educação', 4),
    ('\bluz\b|\bg[aá]s\b|energia|edp|condom|aluguel|iptu', 'Moradia', 5),
    ('pag fone|vivo|claro|\btim\b|telefone|internet', 'Contas', 6),
    ('extrabom|extraplus|carone|hortomercad|wizmart|supermerc|atacad|conveni', 'Mercado', 7),
    ('\bbar\b|boteco|barril|restaurante|padaria|ifood|z[eé] delivery|cacau show|bacio di latte|lindt|churrasq|coco bambu', 'Alimentação', 8),
    ('natacao|regatas|loteria|cinema|ingresso', 'Lazer', 9),
    ('temu|aliexpress|shopee|mercadolivre|amazon|kalunga', 'Compras', 10)
  ) as v(padrao, cat, ordem) loop
    select id into cat_id from categorias where user_id = u and lower(nome) = lower(c.cat) limit 1;
    if cat_id is not null and not exists (select 1 from regras_categoria where user_id = u and padrao = c.padrao) then
      insert into regras_categoria (user_id, padrao, categoria_id, ordem) values (u, c.padrao, cat_id, c.ordem);
    end if;
  end loop;

  select id into nubank_id from contas where user_id = u and lower(nome) = 'nubank' limit 1;
  if nubank_id is null then insert into contas (user_id, nome, tipo) values (u, 'Nubank', 'corrente') returning id into nubank_id; end if;
  select id into caixa_id from contas where user_id = u and lower(nome) = 'caixa' limit 1;
  if caixa_id is null then insert into contas (user_id, nome, tipo) values (u, 'Caixa', 'corrente') returning id into caixa_id; end if;

  if not exists (select 1 from origens where user_id = u and parser = 'nubank_pdf_cartao') then
    insert into origens (user_id, nome, remetente, assunto_contem, anexo, tipo, parser, conta_id, natureza_default, ativo)
    values (u, 'Nubank cartão (fatura PDF)', 'todomundo@nubank.com.br', 'fatura cartão Nubank fechada', 'pdf', 'fatura_cartao', 'nubank_pdf_cartao', nubank_id, 'apenas_pagamento', true);
  end if;
  if not exists (select 1 from origens where user_id = u and parser = 'nubank_extrato') then
    insert into origens (user_id, nome, remetente, assunto_contem, anexo, tipo, parser, conta_id, natureza_default, ativo)
    values (u, 'Nubank conta (extrato)', 'todomundo@nubank.com.br', 'Extrato da sua conta', 'csv', 'extrato_conta', 'nubank_extrato', nubank_id, 'despesa', true);
  end if;
  if not exists (select 1 from origens where user_id = u and parser = 'caixa_extrato') then
    insert into origens (user_id, nome, remetente, assunto_contem, anexo, tipo, parser, conta_id, natureza_default, ativo)
    values (u, 'Caixa (extrato)', null, 'CAIXA compartilhar Arquivo', 'pdf', 'extrato_conta', 'caixa_extrato', caixa_id, 'despesa', true);
  end if;
  return 'ok';
end $$;
revoke all on function public.provisiona_seed_extratos(uuid) from public, anon, authenticated;
