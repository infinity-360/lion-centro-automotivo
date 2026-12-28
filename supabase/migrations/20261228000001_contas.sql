-- Conta do cliente (opcional): dados salvos e histórico. Continua sendo possível comprar sem conta.

create table clientes (
  user_id uuid primary key default auth.uid() references auth.users on delete cascade,
  dados jsonb not null check (jsonb_typeof(dados) = 'object' and length(dados::text) < 4000)
);
alter table clientes enable row level security;
revoke all on clientes from anon, authenticated;
grant select, insert, update on clientes to authenticated;
grant all on clientes to service_role;
create policy "próprios dados" on clientes to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());

alter table pedidos add column user_id uuid references auth.users on delete set null;
create index on pedidos (user_id);

-- Função em vez de política: pedidos tem colunas internas (atencao, mp_pagamento) que o cliente não deve ver.
create function meus_pedidos() returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', id, 'token', token, 'status', status, 'total', total,
    'rastreio', rastreio, 'criado_em', criado_em) order by id desc), '[]')
  from pedidos where user_id = auth.uid() $$;
revoke execute on function meus_pedidos() from public, anon;
grant execute on function meus_pedidos() to authenticated;
