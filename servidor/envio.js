// Frete e etiquetas pelo Melhor Envio.
import { Aviso, pedido as lerPedido, rodar, um } from './banco.js'

const LOJA = {
  name: 'Lion Centro Automotivo', email: 'lioncentroautomotivo@gmail.com', phone: '44997203355',
  company_document: '21271324000134', address: 'Rua Vereador José Fernandes', number: '1042',
  district: 'Jardim Panorama', city: 'Sarandi', state_abbr: 'PR', postal_code: '87113010',
}

async function melhorEnvio(caminho, corpo) {
  if (!process.env.ME_TOKEN) throw new Aviso('O frete ainda não foi configurado nesta loja.')
  const r = await fetch(`${process.env.ME_URL || 'https://melhorenvio.com.br'}/api/v2/me/${caminho}`, {
    method: 'POST',
    headers: {
      Accept: 'application/json', 'Content-Type': 'application/json',
      Authorization: `Bearer ${process.env.ME_TOKEN}`, 'User-Agent': `${LOJA.name} (${LOJA.email})`,
    },
    body: JSON.stringify(corpo),
    signal: AbortSignal.timeout(20_000),
  })
  const dados = await r.json().catch(() => ({}))
  if (!r.ok) {
    console.error('Melhor Envio', caminho, r.status, JSON.stringify(dados))
    throw new Aviso(`Melhor Envio: ${Object.values(dados.errors ?? {}).flat().join(' ') || dados.message || dados.error || r.status}`)
  }
  return dados
}

export async function cotar(cepInformado, itens) {
  const cep = String(cepInformado ?? '').replace(/\D/g, '')
  if (cep.length !== 8) throw new Aviso('CEP inválido.')
  const products = itens.map(({ id, qtd }) => {
    const p = um('select * from produtos where id = ?', id)
    if (!p) throw new Aviso('Há um produto indisponível no carrinho.')
    if (!(p.peso && p.altura && p.largura && p.comprimento)) throw new Aviso(`O frete desta peça é combinado pelo WhatsApp: ${p.nome}`)
    return {
      id: String(id), width: p.largura, height: p.altura, length: p.comprimento, weight: p.peso,
      insurance_value: p.preco_promocional ?? p.preco, quantity: qtd,
    }
  })
  const servicos = await melhorEnvio('shipment/calculate', { from: { postal_code: LOJA.postal_code }, to: { postal_code: cep }, products })
  return [servicos].flat().filter((s) => !s.error && Number(s.custom_price) > 0).map((s) => ({
    id: s.id, nome: `${s.company.name} ${s.name}`, preco: Number(s.custom_price), prazo: s.custom_delivery_time, pacotes: s.packages ?? [],
  })).sort((a, b) => a.preco - b.preco)
}

export async function rastrear(id) {
  const p = lerPedido(id)
  if (!p?.me_etiquetas.length) throw new Aviso('Gere a etiqueta primeiro.')
  const r = await melhorEnvio('shipment/tracking', { orders: p.me_etiquetas })
  const rastreio = Object.values(r).map((e) => e.tracking).filter(Boolean).join(', ')
  if (!rastreio) throw new Aviso('O código de rastreio ainda não saiu. Compre e gere a etiqueta no Melhor Envio.')
  return rastreio
}

// Põe o envio no carrinho do Melhor Envio; a compra é feita lá.
const gerando = new Set()
export async function etiquetar(id, nfe) {
  const p = lerPedido(id)
  if (p?.status !== 'pago') throw new Aviso('O pedido precisa estar pago.')
  if (p.me_etiquetas.length || gerando.has(id)) throw new Aviso('Este pedido já está no carrinho do Melhor Envio.')
  const chave = String(nfe ?? '').replace(/\D/g, '')
  if (chave && chave.length !== 44) throw new Aviso('A chave da NF-e tem 44 números.')
  if (p.itens.some((i) => !i.produto_id)) throw new Aviso('Um produto deste pedido foi excluído. Gere a etiqueta direto no Melhor Envio.')
  gerando.add(id)
  const etiquetas = []
  try {
    const c = p.cliente
    const servico = (await cotar(c.cep, p.itens.map((i) => ({ id: i.produto_id, qtd: i.qtd })))).find((s) => s.id === p.frete_servico)
    if (!servico?.pacotes.length) throw new Aviso(`${p.frete_nome} não está disponível agora. Gere a etiqueta direto no Melhor Envio.`)
    const volumes = servico.pacotes.map((v) => ({ ...v.dimensions, weight: Number(v.weight) }))
    // Estas transportadoras só aceitam um volume por etiqueta.
    const grupos = /correios|j&t|loggi/i.test(servico.nome) ? volumes.map((v) => [v]) : [volumes]
    for (const grupo of grupos) {
      const r = await melhorEnvio('cart', {
        service: p.frete_servico,
        from: { ...LOJA, state_register: chave ? process.env.LOJA_IE : undefined },
        to: {
          name: c.nome, email: c.email, phone: c.telefone, document: c.cpf, address: c.endereco, number: c.numero,
          complement: c.complemento, district: c.bairro, city: c.cidade, state_abbr: c.uf, country_id: 'BR', postal_code: c.cep,
        },
        products: p.itens.map((i) => ({ name: i.nome, quantity: i.qtd, unitary_value: i.preco })),
        volumes: grupo,
        options: {
          platform: LOJA.name, insurance_value: Math.round(p.subtotal / grupos.length * 100) / 100,
          receipt: false, own_hand: false, reverse: false, non_commercial: !chave,
          ...(chave && { invoice: { key: chave } }),
          tags: [{ tag: `Pedido ${p.id}`, url: null }],
        },
      })
      etiquetas.push(r.id)
    }
  } finally {
    if (etiquetas.length) rodar('update pedidos set me_etiquetas = ? where id = ?', JSON.stringify(etiquetas), id)
    gerando.delete(id)
  }
}
