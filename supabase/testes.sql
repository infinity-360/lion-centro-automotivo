-- Autoteste das regras de estoque e pedido. Cole no SQL Editor: desfaz tudo no final.
begin;
do $$
declare a bigint; b bigint; p jsonb; itens jsonb; falhou boolean := false;
  frete jsonb := '{"id":1,"nome":"PAC","preco":20,"prazo":5}';
begin
  insert into produtos (nome,preco,preco_promocional,estoque,peso,altura,largura,comprimento,ativo)
    values ('A',100,80,5,1,10,10,10,true) returning id into a;
  insert into produtos (nome,preco,estoque,peso,altura,largura,comprimento,ativo)
    values ('B',50,1,1,10,10,10,true) returning id into b;
  itens := jsonb_build_array(jsonb_build_object('id',a,'qtd',2), jsonb_build_object('id',b,'qtd',1));

  p := criar_pedido('{}', itens, frete);
  assert (p->>'total')::numeric = 230, 'total usa preço promocional + frete';
  assert (select estoque from produtos where id=a) = 3, 'reserva estoque';

  begin perform criar_pedido('{}', itens, frete); exception when others then falhou := true; end;
  assert falhou, 'não vende sem estoque';
  assert (select estoque from produtos where id=a) = 3, 'pedido recusado não mexe no estoque';

  perform registrar_pagamento((p->>'id')::bigint, '1', 'approved', 100);
  assert (select status from pedidos where id=(p->>'id')::bigint) = 'aguardando', 'valor menor não quita';
  perform registrar_pagamento((p->>'id')::bigint, '2', 'approved', 230);
  perform registrar_pagamento((p->>'id')::bigint, '2', 'approved', 230);
  assert (select status from pedidos where id=(p->>'id')::bigint) = 'pago', 'quita';
  assert (select estoque from produtos where id=a) = 3, 'webhook repetido não baixa de novo';
  perform cancelar_pedido((p->>'id')::bigint);
  assert (select estoque from produtos where id=a) = 5, 'cancelar devolve';
  perform registrar_pagamento((p->>'id')::bigint, '2', 'approved', 230);
  assert (select status from pedidos where id=(p->>'id')::bigint) = 'cancelado', 'aviso antigo não reabre';

  p := criar_pedido('{}', itens, frete);
  update pedidos set criado_em = now() - interval '3 hours' where id=(p->>'id')::bigint;
  perform expirar_pedidos();
  assert (select estoque from produtos where id=b) = 1, 'expirar devolve';
  update produtos set estoque = 0 where id=b;
  perform registrar_pagamento((p->>'id')::bigint, '3', 'approved', 230);
  assert (select status='pago' and not estoque_baixado and atencao<>'' from pedidos where id=(p->>'id')::bigint), 'pago tarde sem estoque avisa';
  perform cancelar_pedido((p->>'id')::bigint);
  assert (select estoque from produtos where id=b) = 0, 'não devolve o que não baixou';
  assert (select count(*) from pg_proc where pronamespace='public'::regnamespace
    and proname in ('criar_pedido','registrar_pagamento','cancelar_pedido','expirar_pedidos')
    and has_function_privilege('anon', oid, 'execute')) = 0, 'visitante não chama função interna';
end $$;

-- Conta: cada cliente só vê o que é dele e não ganha acesso de lojista.
do $$
declare ana uuid := gen_random_uuid(); bia uuid := gen_random_uuid(); prod bigint; falhou boolean := false;
begin
  insert into auth.users (id, email) values (ana, 'ana@teste.invalid'), (bia, 'bia@teste.invalid');
  insert into produtos (nome,preco,estoque,peso,altura,largura,comprimento,ativo)
    values ('C',10,5,1,10,10,10,true) returning id into prod;
  perform criar_pedido('{}', jsonb_build_array(jsonb_build_object('id',prod,'qtd',1)), '{"id":1,"nome":"PAC","preco":20,"prazo":5}');
  update pedidos set user_id = ana where id = (select max(id) from pedidos);

  perform set_config('request.jwt.claims', json_build_object('sub', ana, 'role', 'authenticated')::text, true);
  set local role authenticated;
  insert into clientes (dados) values ('{"nome":"Ana"}');
  assert jsonb_array_length(meus_pedidos()) = 1, 'cliente vê o próprio pedido';
  assert not meus_pedidos()->0 ? 'atencao', 'cliente não vê anotação interna';
  assert (select count(*) from pedidos) = 0, 'cliente não lê a tabela de pedidos';
  begin perform mover_estoque(prod, 1, 'entrada'); exception when others then falhou := true; end;
  assert falhou, 'cliente não mexe no estoque';
  update produtos set preco = 1 where id = prod;
  assert (select preco from produtos where id = prod) = 10, 'cliente não muda preço';

  perform set_config('request.jwt.claims', json_build_object('sub', bia, 'role', 'authenticated')::text, true);
  assert jsonb_array_length(meus_pedidos()) = 0, 'não vê pedido de outro';
  assert (select count(*) from clientes) = 0, 'não vê dados de outro';
  update clientes set dados = '{}';
  falhou := false;
  begin insert into clientes values (ana, '{}'); exception when others then falhou := true; end;
  assert falhou, 'não grava em nome de outro';
  falhou := false;
  begin insert into lojistas values (bia); exception when others then falhou := true; end;
  assert falhou, 'cliente não vira lojista';
  reset role;
  assert (select dados->>'nome' from clientes where user_id = ana) = 'Ana', 'não altera dados de outro';
  assert not has_function_privilege('anon', 'meus_pedidos()', 'execute'), 'visitante não lista pedidos';
end $$;
rollback;
