import { createClient } from 'npm:@supabase/supabase-js@2'

export const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
  auth: { persistSession: false },
})

export const LOJA = {
  name: 'Lion Centro Automotivo',
  email: 'lioncentroautomotivo@gmail.com',
  phone: '44997203355',
  company_document: '21271324000134',
  address: 'Rua Vereador José Fernandes',
  number: '1042',
  district: 'Jardim Panorama',
  city: 'Sarandi',
  state_abbr: 'PR',
  postal_code: '87113010',
}

// Erro cuja mensagem pode aparecer para o cliente.
export class Aviso extends Error {}

const cabecalhos = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Content-Type': 'application/json',
}

// deno-lint-ignore no-explicit-any
export function servir(acao: (corpo: any, req: Request) => Promise<unknown>) {
  Deno.serve(async (req) => {
    if (req.method === 'OPTIONS') return new Response('ok', { headers: cabecalhos })
    try {
      return new Response(JSON.stringify(await acao(await req.json(), req)), { headers: cabecalhos })
    } catch (e) {
      if (!(e instanceof Aviso)) console.error(e)
      const erro = e instanceof Aviso ? e.message : 'Algo deu errado. Tente de novo em instantes.'
      return new Response(JSON.stringify({ erro }), { status: 400, headers: cabecalhos })
    }
  })
}

export async function melhorEnvio(caminho: string, corpo: unknown) {
  const token = Deno.env.get('ME_TOKEN')
  if (!token) throw new Aviso('O frete ainda não foi configurado nesta loja.')
  const r = await fetch(`${Deno.env.get('ME_URL') ?? 'https://melhorenvio.com.br'}/api/v2/me/${caminho}`, {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
      'User-Agent': `${LOJA.name} (${LOJA.email})`,
    },
    body: JSON.stringify(corpo),
  })
  const dados = await r.json().catch(() => ({}))
  if (!r.ok) {
    console.error('Melhor Envio', caminho, r.status, JSON.stringify(dados))
    const detalhe = Object.values(dados.errors ?? {}).flat().join(' ') || dados.message || dados.error || r.status
    throw new Aviso(`Melhor Envio: ${detalhe}`)
  }
  return dados
}

export type Item = { id: number; qtd: number }

export function validarItens(itens: unknown): Item[] {
  const ok = Array.isArray(itens) && itens.length > 0 && itens.length <= 50 &&
    itens.every((i) => Number.isInteger(i?.id) && Number.isInteger(i?.qtd) && i.qtd > 0 && i.qtd <= 999)
  if (!ok) throw new Aviso('Carrinho inválido.')
  return itens as Item[]
}

export async function cotar(cepInformado: unknown, itens: Item[]) {
  const cep = String(cepInformado ?? '').replace(/\D/g, '')
  if (cep.length !== 8) throw new Aviso('CEP inválido.')
  const { data: produtos, error } = await db.from('produtos')
    .select('id,preco,preco_promocional,peso,altura,largura,comprimento').in('id', itens.map((i) => i.id))
  if (error) throw error
  const products = itens.map(({ id, qtd }) => {
    const p = produtos.find((x) => x.id === id)
    if (!p?.peso) throw new Aviso('Há um produto indisponível no carrinho.')
    return {
      id: String(id),
      width: p.largura,
      height: p.altura,
      length: p.comprimento,
      weight: Number(p.peso),
      insurance_value: Number(p.preco_promocional ?? p.preco),
      quantity: qtd,
    }
  })
  const servicos = await melhorEnvio('shipment/calculate', {
    from: { postal_code: LOJA.postal_code },
    to: { postal_code: cep },
    products,
  })
  return [servicos].flat()
    // deno-lint-ignore no-explicit-any
    .filter((s: any) => !s.error && Number(s.custom_price) > 0)
    // deno-lint-ignore no-explicit-any
    .map((s: any) => ({
      id: s.id as number,
      nome: `${s.company.name} ${s.name}`,
      preco: Number(s.custom_price),
      prazo: s.custom_delivery_time as number,
      pacotes: s.packages ?? [],
    }))
    .sort((a, b) => a.preco - b.preco)
}
