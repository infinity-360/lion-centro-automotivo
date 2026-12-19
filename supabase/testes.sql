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
rollback;
