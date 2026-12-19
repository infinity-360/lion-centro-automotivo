// Baixa os anúncios ativos da conta autorizada do Mercado Livre para loja/produtos.csv.
// Uso: node importar-ml.mjs   (veja ATIVAR.md, parte 4)
import { createInterface } from 'node:readline/promises'
import { writeFile } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'

const API = 'https://api.mercadolibre.com'
const VOLTA = 'https://infinity-360.github.io/lion-centro-automotivo/'
const CONDICAO = { new: 'novo', used: 'usado', not_specified: 'não informada' }

async function pedir(caminho, opcoes) {
  const r = await fetch(API + caminho, opcoes)
  const d = await r.json().catch(() => ({}))
  if (!r.ok) throw Error(`Mercado Livre ${r.status} em ${caminho.split('?')[0]}: ${d.message ?? d.error ?? ''}`)
  return d
}

// "500 g" -> 0.5 kg; "12 cm" e "120 mm" -> 12 cm
function medida(texto) {
  const [, n, unidade] = /^([\d.,]+)\s*(kg|g|mm|cm|m)\b/i.exec(texto ?? '') ?? []
  if (!n) return ''
  const fator = { kg: 1, g: 0.001, mm: 0.1, cm: 1, m: 100 }[unidade.toLowerCase()]
  return String(Number((Number(n.replace(',', '.')) * fator).toFixed(3))).replace('.', ',')
}

export function paraLinha(item, descricao) {
  const atributo = (...ids) => ids.map((id) => item.attributes?.find((a) => a.id === id)?.value_name).find(Boolean) ?? ''
  return {
    sku: atributo('SELLER_SKU') || item.seller_custom_field || item.id,
    nome: item.title,
    preco: String(item.price).replace('.', ','),
    estoque: String(item.available_quantity),
    marca: atributo('BRAND'),
    categoria: '',
    descricao: `Condição: ${CONDICAO[item.condition] ?? 'não informada'}.\n\n${descricao}`.trim(),
    fotos: (item.pictures ?? []).map((f) => f.secure_url).filter(Boolean).join(' '),
    peso: medida(atributo('SELLER_PACKAGE_WEIGHT', 'PACKAGE_WEIGHT')),
    altura: medida(atributo('SELLER_PACKAGE_HEIGHT', 'PACKAGE_HEIGHT')),
    largura: medida(atributo('SELLER_PACKAGE_WIDTH', 'PACKAGE_WIDTH')),
    comprimento: medida(atributo('SELLER_PACKAGE_LENGTH', 'PACKAGE_LENGTH')),
  }
}

export function paraCsv(linhas) {
  const campo = (v) => `"${v.replaceAll('"', '""')}"`
  const colunas = Object.keys(linhas[0])
  return '\uFEFF' + [colunas.join(';'), ...linhas.map((l) => colunas.map((c) => campo(l[c])).join(';'))].join('\n')
}

export async function baixar(token) {
  const auth = { headers: { Authorization: `Bearer ${token}` } }
  const eu = await pedir('/users/me', auth)
  console.log(`Conta: ${eu.nickname}`)
  const ids = []
  for (let cursor = ''; ;) {
    const p = await pedir(`/users/${eu.id}/items/search?status=active&search_type=scan&limit=100${cursor && `&scroll_id=${encodeURIComponent(cursor)}`}`, auth)
    if (!p.results?.length) break
    ids.push(...p.results)
    cursor = p.scroll_id
    if (!cursor) break
  }
  const linhas = []
  for (let i = 0; i < ids.length; i += 20) {
    const lote = await pedir(`/items?ids=${ids.slice(i, i + 20).join(',')}&include_attributes=all`, auth)
    linhas.push(...await Promise.all(lote.map(async ({ code, body }) => {
      if (code !== 200) throw Error(`Não consegui ler o anúncio ${body?.id ?? ''} (${code}).`)
      // Anúncio sem descrição responde 404.
      const d = await pedir(`/items/${body.id}/description`, auth).catch((e) => { if (/ 404 /.test(e.message)) return {}; throw e })
      return paraLinha(body, d.plain_text ?? '')
    })))
    console.log(`${linhas.length} de ${ids.length} anúncios`)
  }
  return linhas
}

async function principal() {
  const tela = createInterface({ input: process.stdin, output: process.stdout })
  const id = (await tela.question('ID do aplicativo: ')).trim()
  const segredo = (await tela.question('Chave secreta: ')).trim()
  console.log(`\nAbra este link com a conta de vendedor da Lion e autorize:\nhttps://auth.mercadolivre.com.br/authorization?response_type=code&client_id=${encodeURIComponent(id)}&redirect_uri=${encodeURIComponent(VOLTA)}\n`)
  const colado = (await tela.question('Depois de autorizar, cole aqui o endereço da página que abriu: ')).trim()
  tela.close()
  const code = colado.startsWith('http') ? new URL(colado).searchParams.get('code') : colado
  const { access_token } = await pedir('/oauth/token', {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'authorization_code', client_id: id, client_secret: segredo, code: code ?? '', redirect_uri: VOLTA }),
  })
  const linhas = await baixar(access_token)
  if (!linhas.length) throw Error('Esta conta não tem anúncios ativos.')
  await writeFile(new URL('loja/produtos.csv', import.meta.url), paraCsv(linhas))
  console.log(`\nPronto: ${linhas.length} produtos em loja/produtos.csv`)
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  principal().catch((e) => { console.error(`\nErro: ${e.message}`); process.exitCode = 1 })
}
