import { Aviso, cotar, db, servir, validarItens } from '../_shared/lion.ts'
import { validarCliente } from '../_shared/cliente.ts'

servir(async (corpo, req) => {
  const mp = Deno.env.get('MP_TOKEN'), site = Deno.env.get('SITE_URL')
  if (!mp || !site) throw new Aviso('O pagamento ainda não foi configurado nesta loja.')

  const itens = validarItens(corpo.itens)
  const { cliente, erro } = validarCliente(corpo.cliente)
  if (!cliente) throw new Aviso(erro!)

  // Preço e frete nunca vêm do navegador: o frete é cotado de novo e o preço sai do banco.
  const servico = (await cotar(cliente.cep, itens)).find((s) => s.id === corpo.servico)
  if (!servico) throw new Aviso('Esta forma de envio não está mais disponível. Calcule o frete de novo.')

  const { data: pedido, error } = await db.rpc('criar_pedido', {
    p_cliente: cliente,
    p_itens: itens,
    p_frete: { id: servico.id, nome: servico.nome, preco: servico.preco, prazo: servico.prazo },
  })
  if (error) throw error.code === 'P0001' ? new Aviso(error.message) : error

  // Sem login, o cabeçalho traz só a chave pública e o pedido fica sem conta.
  const { data: { user } } = await db.auth.getUser(req.headers.get('Authorization')?.replace('Bearer ', '') ?? '')

  const volta = `${site}/loja/?pedido=${pedido.token}`
  const [first_name, ...resto] = cliente.nome.split(' ')
  try {
    if (user) {
      const { error } = await db.from('pedidos').update({ user_id: user.id }).eq('id', pedido.id)
      if (error) throw error
    }
    const r = await fetch('https://api.mercadopago.com/checkout/preferences', {
      method: 'POST',
      headers: { Authorization: `Bearer ${mp}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        external_reference: String(pedido.id),
        items: [
          // deno-lint-ignore no-explicit-any
          ...pedido.itens.map((i: any) => ({
            id: String(i.produto_id), title: i.nome, quantity: i.qtd, unit_price: Number(i.preco), currency_id: 'BRL',
          })),
          { id: 'frete', title: `Frete ${pedido.frete_nome}`, quantity: 1, unit_price: Number(pedido.frete), currency_id: 'BRL' },
        ],
        payer: {
          name: first_name, surname: resto.join(' '), email: cliente.email,
          identification: { type: 'CPF', number: cliente.cpf },
        },
        back_urls: { success: volta, pending: volta, failure: volta },
        auto_return: 'approved',
        notification_url: `${Deno.env.get('SUPABASE_URL')}/functions/v1/mp-webhook`,
        // Boleto leva dias para compensar e a reserva de estoque dura 2 horas.
        payment_methods: { excluded_payment_types: [{ id: 'ticket' }, { id: 'atm' }] },
        expires: true,
        expiration_date_to: new Date(Date.now() + 90 * 60_000).toISOString(),
        date_of_expiration: new Date(Date.now() + 90 * 60_000).toISOString(),
      }),
    })
    if (!r.ok) throw new Error(`Mercado Pago ${r.status}: ${await r.text()}`)
    return { url: (await r.json()).init_point }
  } catch (e) {
    await db.rpc('cancelar_pedido', { p_id: pedido.id })
    throw e
  }
})
