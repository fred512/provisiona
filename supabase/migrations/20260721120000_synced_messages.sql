-- Dedup por mensagem, não por anexo. O Gmail regenera o attachmentId a cada
-- fetch da mensagem, então o dedup antigo (synced_attachments, chave por
-- attachment_id) nunca casava: cada sync reprocessava o mesmo PDF e gastava o
-- orçamento de PDFs relendo lixo — modelos processados por último (ex.: UVV)
-- podiam nunca ser alcançados. Agora marcamos a mensagem inteira como varrida.
create table if not exists public.synced_messages (
  user_id uuid not null references auth.users(id) on delete cascade,
  message_id text not null,
  created_at timestamptz not null default now(),
  primary key (user_id, message_id)
);

alter table public.synced_messages enable row level security;

-- A tabela antiga public.synced_attachments (chave por attachment_id instável)
-- ficou obsoleta e não é mais referenciada pela função. Pode ser removida
-- manualmente depois: drop table if exists public.synced_attachments;
