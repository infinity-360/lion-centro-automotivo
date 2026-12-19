import { Aviso, cotar, db, LOJA, melhorEnvio, servir } from '../_shared/lion.ts'

// Só o lojista usa. 'etiqueta' põe o envio no carrinho do Melhor Envio (a compra é feita lá); 'rastreio' busca o código.
servir(async ({ acao, pedido: id, nfe }, req) => {
  const token = req.headers.get('Authorization')?.replace('Bearer ', '') ?? ''
  const { data: { user } } = await db.auth.getUser(token)
  const { data: lojista } = await db.from('lojistas').select('user_id').eq('user_id', user?.id ?? crypto.randomUUID()).maybeSingle()
  if (!lojista) throw new Aviso('Acesso negado.')

  const { data: pedido, error } = await db.from('pedidos').select('*, pedido_itens(*)').eq('id', id).single()
  if (error) throw error

  if (acao === 'rastreio') {
    if (!pedido.me_etiquetas.length) throw new Aviso('Gere a etiqueta primeiro.')
    const r = await melhorEnvio('shipment/tracking', { orders: pedido.me_etiquetas })
    // deno-lint-ignore no-explicit-any
    const rastreio = Object.values(r).map((e: any) => e.tracking).filter(Boolean).join(', ')
    if (!rastreio) throw new Aviso('O código de rastreio ainda não saiu. Compre e gere a etiqueta no Melhor Envio.')
    return { rastreio }
  }

  if (pedido.status !== 'pago') throw new Aviso('O pedido precisa estar pago.')
  if (pedido.me_etiquetas.length) throw new Aviso('Este pedido já está no carrinho do Melhor Envio.')
  const chave = String(nfe ?? '').replace(/\D/g, '')
  if (chave && chave.length !== 44) throw new Aviso('A chave da NF-e tem 44 números.')

  const itens = pedido.pedido_itens
  // deno-lint-ignore no-explicit-any
  if (itens.some((i: any) => !i.produto_id)) throw new Aviso('Um produto deste pedido foi excluído. Gere a etiqueta direto no Melhor Envio.')
  const c = pedido.cliente
  // deno-lint-ignore no-explicit-any
  const servico = (await cotar(c.cep, itens.map((i: any) => ({ id: i.produto_id, qtd: i.qtd })))).find((s) => s.id === pedido.frete_servico)
  if (!servico?.pacotes.length) throw new Aviso(`${pedido.frete_nome} não está disponível agora. Gere a etiqueta direto no Melhor Envio.`)

  // deno-lint-ignore no-explicit-any
  const volumes = servico.pacotes.map((p: any) => ({ ...p.dimensions, weight: Number(p.weight) }))
  // Estas transportadoras só aceitam um volume por etiqueta.
  const umPorVez = /correios|j&t|loggi/i.test(servico.nome)
  // deno-lint-ignore no-explicit-any
  const grupos = umPorVez ? volumes.map((v: any) => [v]) : [volumes]
  const etiquetas: string[] = []
  try {
    for (const grupo of grupos) {
      const r = await melhorEnvio('cart', {
        service: pedido.frete_servico,
        from: { ...LOJA, state_register: chave ? Deno.env.get('LOJA_IE') : undefined },
        to: {
          name: c.nome, email: c.email, phone: c.telefone, document: c.cpf, address: c.endereco, number: c.numero,
          complement: c.complemento, district: c.bairro, city: c.cidade, state_abbr: c.uf, country_id: 'BR', postal_code: c.cep,
        },
        // deno-lint-ignore no-explicit-any
        products: itens.map((i: any) => ({ name: i.nome, quantity: i.qtd, unitary_value: Number(i.preco) })),
        volumes: grupo,
        options: {
          platform: LOJA.name,
          insurance_value: Math.round(Number(pedido.subtotal) / grupos.length * 100) / 100,
          receipt: false, own_hand: false, reverse: false, non_commercial: !chave,
          ...(chave && { invoice: { key: chave } }),
          tags: [{ tag: `Pedido ${pedido.id}`, url: null }],
        },
      })
      etiquetas.push(r.id)
    }
  } finally {
    if (etiquetas.length) await db.from('pedidos').update({ me_etiquetas: etiquetas }).eq('id', id)
  }
  return { etiquetas }
})
