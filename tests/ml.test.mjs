import test from 'node:test'
import assert from 'node:assert/strict'
import { baixar, paraCsv } from '../importar-ml.mjs'
import { lerProdutos } from '../painel/csv.js'

test('anúncio do Mercado Livre chega inteiro na loja', async (t) => {
  const item = (id, extra) => ({
    code: 200, body: {
      id, title: 'Tampa "original"; usada', price: 1234.5, available_quantity: 2, condition: 'used',
      pictures: [{ secure_url: 'https://http2.mlstatic.com/a.jpg' }, { secure_url: 'https://http2.mlstatic.com/b.jpg' }],
      attributes: [{ id: 'BRAND', value_name: 'Peugeot' }, { id: 'SELLER_PACKAGE_WEIGHT', value_name: '1234 g' }, { id: 'SELLER_PACKAGE_HEIGHT', value_name: '10.5 cm' }],
      ...extra,
    },
  })
  t.mock.method(console, 'log', () => {})
  t.mock.method(globalThis, 'fetch', async (url) => {
    const u = new URL(url), r = (d, status = 200) => new Response(JSON.stringify(d), { status })
    if (u.pathname === '/users/me') return r({ id: 5, nickname: 'LION' })
    if (u.pathname === '/users/5/items/search') return r(u.searchParams.get('scroll_id') ? { results: [], scroll_id: 'x' } : { results: ['MLB1', 'MLB2'], scroll_id: 'x' })
    if (u.pathname === '/items') return r([item('MLB1'), item('MLB2', { price: 50, attributes: [] })])
    if (u.pathname === '/items/MLB1/description') return r({ plain_text: 'linha 1, com vírgula, muitas, muitas, muitas, muitas, muitas\nlinha 2' })
    return r({ message: 'not found' }, 404)
  })
  const [a, b] = lerProdutos(paraCsv(await baixar('t')))
  assert.deepEqual([a.nome, a.preco, a.estoque, a.sku, a.marca, a.peso, a.altura, a.largura, a.fotos.length],
    ['Tampa "original"; usada', 1234.5, 2, 'MLB1', 'Peugeot', 1.234, 11, null, 2])
  assert.match(a.descricao, /^Condição: usado\.\n\nlinha 1.*\nlinha 2$/)
  assert.deepEqual([b.preco, b.descricao, b.peso], [50, 'Condição: usado.', null])
})
