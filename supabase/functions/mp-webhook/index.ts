import { db } from '../_shared/lion.ts'

// O conteúdo do aviso não é confiável: só o id é usado, e o pagamento é consultado direto no Mercado Pago.
Deno.serve(async (req) => {
  const q = new URL(req.url).searchParams
  const corpo = await req.json().catch(() => ({}))
  const tipo = corpo.type ?? q.get('type') ?? q.get('topic')
  const id = String(corpo.data?.id ?? q.get('data.id') ?? q.get('id') ?? '')
  if (tipo !== 'payment' || !/^\d+$/.test(id)) return new Response('ignorado')

  const r = await fetch(`https://api.mercadopago.com/v1/payments/${id}`, {
    headers: { Authorization: `Bearer ${Deno.env.get('MP_TOKEN')}` },
  })
  if (r.status === 404) return new Response('ignorado')
  if (!r.ok) return new Response('erro', { status: 500 }) // o Mercado Pago tenta de novo
  const p = await r.json()
  if (!/^\d+$/.test(p.external_reference ?? '')) return new Response('ignorado')

  const { error } = await db.rpc('registrar_pagamento', {
    p_id: Number(p.external_reference), p_pagamento: id, p_status: p.status, p_valor: p.transaction_amount,
  })
  if (error) console.error(error)
  return new Response(error ? 'erro' : 'ok', { status: error ? 500 : 200 })
})
