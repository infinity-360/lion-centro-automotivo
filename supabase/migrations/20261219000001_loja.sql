-- Loja da Lion: produtos, estoque e pedidos. Estoque e pedidos só mudam pelas funções abaixo.

create table lojistas (
  user_id uuid primary key references auth.users on delete cascade
);

create table produtos (
  id bigint generated always as identity primary key,
  nome text not null check (length(trim(nome)) > 0),
  descricao text not null default '',
  compatibilidade text not null default '',
  categoria text not null default '',
  marca text not null default '',
  sku text unique,
  preco numeric(10,2) not null check (preco > 0),
  preco_promocional numeric(10,2) check (preco_promocional > 0 and preco_promocional < preco),
  estoque int not null default 0 check (estoque >= 0),
  estoque_minimo int not null default 0 check (estoque_minimo >= 0),
  peso numeric(8,3) check (peso > 0),
  altura int check (altura > 0),
  largura int check (largura > 0),
  comprimento int check (comprimento > 0),
  fotos text[] not null default '{}',
  ativo boolean not null default false,
  criado_em timestamptz not null default now(),
  constraint frete_para_publicar check (
    not ativo or (peso is not null and altura is not null and largura is not null and comprimento is not null))
);

create table pedidos (
  id bigint generated always as identity primary key,
  token uuid not null unique default gen_random_uuid(),
  status text not null default 'aguardando'
    check (status in ('aguardando','pago','enviado','entregue','cancelado')),
  cliente jsonb not null,
  subtotal numeric(10,2) not null,
  frete numeric(10,2) not null check (frete >= 0),
  frete_servico int not null,
  frete_nome text not null,
  frete_prazo int,
  total numeric(10,2) not null,
  estoque_baixado boolean not null default true,
  mp_pagamento text,
  me_etiquetas text[] not null default '{}',
  rastreio text not null default '',
  atencao text not null default '',
  criado_em timestamptz not null default now()
);
create index on pedidos (status, criado_em);

create table pedido_itens (
  pedido_id bigint not null references pedidos on delete cascade,
  produto_id bigint references produtos on delete set null,
  nome text not null,
  preco numeric(10,2) not null,
  qtd int not null check (qtd > 0)
);
create index on pedido_itens (pedido_id);

create table movimentos (
  id bigint generated always as identity primary key,
  produto_id bigint not null references produtos on delete cascade,
  qtd int not null check (qtd <> 0),
  tipo text not null check (tipo in ('entrada','servico','ajuste','venda','cancelamento')),
  pedido_id bigint references pedidos on delete set null,
  obs text not null default '',
  criado_em timestamptz not null default now()
);
create index on movimentos (produto_id, id desc);

-- Permissões -----------------------------------------------------------------

create function eh_lojista() returns boolean
language sql stable security definer set search_path = public as
$$ select exists (select 1 from lojistas where user_id = auth.uid()) $$;

alter table lojistas enable row level security;
alter table produtos enable row level security;
alter table pedidos enable row level security;
alter table pedido_itens enable row level security;
alter table movimentos enable row level security;

revoke all on lojistas, produtos, pedidos, pedido_itens, movimentos from anon, authenticated;
grant select on produtos to anon, authenticated;
grant select on pedidos, pedido_itens, movimentos to authenticated;
grant delete on produtos to authenticated;
-- estoque fica de fora: salvar o cadastro não pode apagar uma venda que acabou de acontecer.
grant insert (nome,descricao,compatibilidade,categoria,marca,sku,preco,preco_promocional,estoque_minimo,peso,altura,largura,comprimento,fotos,ativo),
      update (nome,descricao,compatibilidade,categoria,marca,sku,preco,preco_promocional,estoque_minimo,peso,altura,largura,comprimento,fotos,ativo)
  on produtos to authenticated;
grant all on lojistas, produtos, pedidos, pedido_itens, movimentos to service_role;

create policy "vitrine" on produtos for select using (ativo or eh_lojista());
create policy "cadastra" on produtos for insert to authenticated with check (eh_lojista());
create policy "edita" on produtos for update to authenticated using (eh_lojista()) with check (eh_lojista());
create policy "exclui" on produtos for delete to authenticated using (eh_lojista());
create policy "lojista" on pedidos for select to authenticated using (eh_lojista());
create policy "lojista" on pedido_itens for select to authenticated using (eh_lojista());
create policy "lojista" on movimentos for select to authenticated using (eh_lojista());

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('produtos', 'produtos', true, 5242880, array['image/webp','image/jpeg','image/png']);
create policy "lojista envia fotos" on storage.objects for insert to authenticated
  with check (bucket_id = 'produtos' and public.eh_lojista());

-- Estoque e pedidos ------------------------------------------------------------

create function mover_estoque(p_produto bigint, p_qtd int, p_tipo text, p_obs text default '') returns int
language plpgsql security definer set search_path = public as $$
declare v_estoque int;
begin
  if not eh_lojista() then raise exception 'Acesso negado'; end if;
  if p_tipo not in ('entrada','servico','ajuste') then raise exception 'Tipo inválido'; end if;
  update produtos set estoque = estoque + p_qtd
    where id = p_produto and estoque + p_qtd >= 0 returning estoque into v_estoque;
  if not found then raise exception 'Estoque insuficiente'; end if;
  insert into movimentos (produto_id, qtd, tipo, obs) values (p_produto, p_qtd, p_tipo, coalesce(p_obs, ''));
  return v_estoque;
end $$;

-- Reserva o estoque ao criar o pedido; expirar_pedidos() devolve se não houver pagamento.
-- shortcut: sem captcha, um robô pode reservar peças por até 2h; pôr Cloudflare Turnstile se houver abuso.
create function criar_pedido(p_cliente jsonb, p_itens jsonb, p_frete jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_pedido pedidos; v_item record; v_subtotal numeric(10,2) := 0;
begin
  insert into pedidos (cliente, subtotal, frete, frete_servico, frete_nome, frete_prazo, total)
  values (p_cliente, 0, (p_frete->>'preco')::numeric, (p_frete->>'id')::int, p_frete->>'nome', (p_frete->>'prazo')::int, 0)
  returning * into v_pedido;

  for v_item in
    select p.id, p.nome, p.estoque, p.ativo, coalesce(p.preco_promocional, p.preco) as preco, i.qtd
    from (select (e->>'id')::bigint as id, sum((e->>'qtd')::int)::int as qtd
          from jsonb_array_elements(p_itens) e group by 1) i
    join produtos p on p.id = i.id order by p.id for update of p
  loop
    if not v_item.ativo or v_item.estoque < v_item.qtd then
      raise exception 'Estoque insuficiente: %', v_item.nome;
    end if;
    update produtos set estoque = estoque - v_item.qtd where id = v_item.id;
    insert into pedido_itens values (v_pedido.id, v_item.id, v_item.nome, v_item.preco, v_item.qtd);
    insert into movimentos (produto_id, qtd, tipo, pedido_id) values (v_item.id, -v_item.qtd, 'venda', v_pedido.id);
    v_subtotal := v_subtotal + v_item.preco * v_item.qtd;
  end loop;
  if (select count(*) from pedido_itens where pedido_id = v_pedido.id)
     is distinct from (select count(distinct e->>'id') from jsonb_array_elements(p_itens) e)
     or v_subtotal = 0 then
    raise exception 'Há um produto indisponível no carrinho';
  end if;

  update pedidos set subtotal = v_subtotal, total = v_subtotal + frete where id = v_pedido.id returning * into v_pedido;
  return to_jsonb(v_pedido) || jsonb_build_object('itens',
    (select jsonb_agg(to_jsonb(i)) from pedido_itens i where pedido_id = v_pedido.id));
end $$;

create function cancelar_pedido(p_id bigint) returns void
language plpgsql security definer set search_path = public as $$
declare v_pedido pedidos;
begin
  select * into v_pedido from pedidos where id = p_id for update;
  if v_pedido.status not in ('aguardando','pago') then raise exception 'Este pedido não pode ser cancelado'; end if;
  if v_pedido.estoque_baixado then
    update produtos p set estoque = p.estoque + i.qtd from pedido_itens i where i.pedido_id = p_id and p.id = i.produto_id;
    insert into movimentos (produto_id, qtd, tipo, pedido_id)
      select produto_id, qtd, 'cancelamento', p_id from pedido_itens where pedido_id = p_id and produto_id is not null;
  end if;
  update pedidos set status = 'cancelado', estoque_baixado = false where id = p_id;
end $$;

create function expirar_pedidos() returns void
language plpgsql security definer set search_path = public as $$
declare v_id bigint;
begin
  for v_id in select id from pedidos where status = 'aguardando' and criado_em < now() - interval '2 hours'
    for update skip locked loop
    perform cancelar_pedido(v_id);
  end loop;
end $$;

-- Chamada pelo webhook, que pode repetir a mesma notificação várias vezes.
create function registrar_pagamento(p_id bigint, p_pagamento text, p_status text, p_valor numeric) returns void
language plpgsql security definer set search_path = public as $$
declare v_pedido pedidos; v_falta boolean;
begin
  select * into v_pedido from pedidos where id = p_id for update;
  if not found then return; end if;

  if p_status in ('refunded','charged_back') and v_pedido.mp_pagamento = p_pagamento then
    update pedidos set atencao = 'Pagamento estornado no Mercado Pago' where id = p_id;
  elsif p_status = 'approved' and v_pedido.mp_pagamento is distinct from p_pagamento then
    if v_pedido.mp_pagamento is not null then
      update pedidos set atencao = 'Pagamento em duplicidade: ' || p_pagamento where id = p_id;
    elsif p_valor < v_pedido.total then
      update pedidos set atencao = 'Pagamento com valor menor: ' || p_pagamento where id = p_id;
    elsif v_pedido.status = 'cancelado' then
      -- Pagou depois de expirar: tenta reservar de novo.
      perform 1 from produtos where id in (select produto_id from pedido_itens where pedido_id = p_id) order by id for update;
      select bool_or(p.id is null or p.estoque < i.qtd) into v_falta
        from pedido_itens i left join produtos p on p.id = i.produto_id where i.pedido_id = p_id;
      if not v_falta then
        update produtos p set estoque = p.estoque - i.qtd from pedido_itens i where i.pedido_id = p_id and p.id = i.produto_id;
        insert into movimentos (produto_id, qtd, tipo, pedido_id)
          select produto_id, -qtd, 'venda', p_id from pedido_itens where pedido_id = p_id;
      end if;
      update pedidos set status = 'pago', mp_pagamento = p_pagamento, estoque_baixado = not v_falta,
        atencao = case when v_falta then 'Pago após expirar e sem estoque: repor ou estornar' else '' end where id = p_id;
    else
      update pedidos set status = 'pago', mp_pagamento = p_pagamento where id = p_id;
    end if;
  end if;
end $$;

create function mudar_status(p_id bigint, p_status text, p_rastreio text default '') returns void
language plpgsql security definer set search_path = public as $$
declare v_atual text;
begin
  if not eh_lojista() then raise exception 'Acesso negado'; end if;
  if p_status = 'cancelado' then perform cancelar_pedido(p_id); return; end if;
  select status into v_atual from pedidos where id = p_id for update;
  if (v_atual, p_status) not in (('pago','enviado'), ('enviado','enviado'), ('enviado','entregue')) then
    raise exception 'Mudança de status não permitida';
  end if;
  update pedidos set status = p_status, rastreio = coalesce(nullif(p_rastreio, ''), rastreio) where id = p_id;
end $$;

-- Acompanhamento pelo cliente: só quem tem o link (token) vê, e sem dados pessoais.
create function ver_pedido(p_token uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('id', id, 'status', status, 'total', total, 'frete', frete, 'frete_nome', frete_nome,
    'rastreio', rastreio, 'itens', (select jsonb_agg(jsonb_build_object('nome', nome, 'preco', preco, 'qtd', qtd))
                                    from pedido_itens where pedido_id = pedidos.id))
  from pedidos where token = p_token $$;

revoke execute on all functions in schema public from public, anon, authenticated;
grant execute on function eh_lojista(), ver_pedido(uuid) to anon, authenticated;
grant execute on function mover_estoque(bigint,int,text,text), mudar_status(bigint,text,text) to authenticated;
grant execute on all functions in schema public to service_role;
