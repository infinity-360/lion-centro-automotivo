// Regras de estoque, pagamento e acesso, com Mercado Pago e Melhor Envio simulados.
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const SITE = 'https://loja.test'
const pasta = mkdtempSync(join(tmpdir(), 'lion-'))
Object.assign(process.env, { DADOS: pasta, SITE_URL: SITE, PAINEL_CHAVE: 'chave', PORT: '0' })
delete process.env.MP_TOKEN
delete process.env.ME_TOKEN

const rede = globalThis.fetch, pagamentos = {}, enviados = []
let mpNoAr = true
globalThis.fetch = async (url, o) => {
  const u = new URL(url), r = (d, status = 200) => new Response(JSON.stringify(d), { status })
  if (u.hostname === '127.0.0.1') return rede(url, o)
  if (o.body) enviados.push([u.pathname, JSON.parse(o.body)])
  if (u.pathname.endsWith('/shipment/calculate')) {
    return r([{ id: 1, name: 'PAC', custom_price: '20.50', custom_delivery_time: 5, company: { name: 'Correios' }, packages: [{ dimensions: { height: 1, width: 1, length: 1 }, weight: '1' }] }])
  }
  if (u.pathname.endsWith('/me/cart')) return r({ id: 'etq' })
  if (u.pathname === '/checkout/preferences') return mpNoAr ? r({ init_point: 'https://mp/pagar' }) : r({}, 500)
  const p = pagamentos[u.pathname.split('/').at(-1)]
  return p ? r(p) : r({}, 404)
}
const banco = await import('../servidor/banco.js')
const { servidor } = await import('../servidor/server.js')
if (!servidor.listening) await new Promise((ok) => servidor.once('listening', ok))
after(() => { servidor.close(); servidor.closeAllConnections(); banco.db.close(); rmSync(pasta, { recursive: true }) })

async function chamar(caminho, corpo, cab = {}) {
  const r = await rede(`http://127.0.0.1:${servidor.address().port}${caminho}`, {
    method: corpo === undefined ? 'GET' : 'POST', headers: { origin: SITE, ...cab }, body: corpo instanceof Buffer ? corpo : corpo && JSON.stringify(corpo),
  })
  return { status: r.status, dados: await r.json().catch(() => null), cookie: r.headers.get('set-cookie') ?? '' }
}
const painel = (rota, corpo) => chamar(`/painel/api/${rota}`, corpo, { 'x-painel': 'chave' })
const base = { nome: 'Farol', preco: 100, preco_promocional: 80, peso: 1, altura: 10, largura: 10, comprimento: 10, ativo: true }
const cliente = { nome: 'Ana Souza', email: 'ana@x.com', telefone: '44999999999', cpf: '52998224725', cep: '87113010', endereco: 'Rua A', numero: '1', bairro: 'Centro', cidade: 'Sarandi', uf: 'PR' }
const estoque = (id) => banco.produtos().find((p) => p.id === id).estoque
async function produto(sku, qtd, extra) {
  const { dados: id } = await painel('produto', { ...base, sku, ...extra })
  if (qtd) await painel('estoque', { id, qtd, tipo: 'entrada' })
  return id
}
const comprar = (id, qtd, cab) => chamar('/api/comprar', { cliente, itens: [{ id, qtd }], servico: 1 }, cab)
const ultimo = () => banco.pedidos()[0]
const pagar = async (n, p) => { pagamentos[n] = p; return chamar('/api/mercadopago', { type: 'payment', data: { id: n } }, { origin: 'https://mp' }) }

test('sem as contas de pagamento e frete, a venda fica desligada', async () => {
  const id = await produto('OFF', 1)
  assert.equal((await chamar('/api/vendas')).dados, false)
  assert.match((await comprar(id, 1)).dados.erro, /WhatsApp/)
  assert.equal(estoque(id), 1)
  assert.equal(banco.pedidos().length, 0)
  Object.assign(process.env, { MP_TOKEN: 'x', ME_TOKEN: 'x' })
  assert.equal((await chamar('/api/vendas')).dados, true)
})

test('painel exige a chave do servidor e a origem do site', async () => {
  assert.equal((await chamar('/painel/api/produtos')).status, 403)
  assert.equal((await chamar('/painel/api/pedidos', undefined, { 'x-painel': 'errada' })).status, 403)
  assert.equal((await chamar('/painel/api/excluir', { id: 1 }, { 'x-painel': 'chave', origin: 'https://outro.site' })).status, 403)
  assert.equal((await painel('produtos')).status, 200)
})

test('cadastro: SKU único, valores inválidos, foto e estoque preservado', async () => {
  const id = await produto('P1', 5)
  assert.match((await painel('produto', { ...base, sku: 'P1' })).dados.erro, /SKU/)
  for (const ruim of [{ preco: 0 }, { preco: 'x' }, { preco_promocional: 100 }, { nome: ' ' }, { altura: 1.5 }, { fotos: ['javascript:alert(1)'] }]) {
    assert.equal((await painel('produto', { ...base, ...ruim })).status, 400, JSON.stringify(ruim))
  }
  await painel('produto', { ...base, id, sku: 'P1', estoque: 99 })
  assert.equal(estoque(id), 5)
  assert.match((await painel('estoque', { id, qtd: -6, tipo: 'servico' })).dados.erro, /insuficiente/)
  const { dados: url } = await painel('foto', Buffer.from('RIFF0000WEBPxxxx'))
  assert.match(url, /^\/api\/fotos\/.+\.webp$/)
  assert.equal((await painel('foto', Buffer.from('<svg onload=alert(1)>'))).status, 400)
  assert.equal((await chamar('/api/fotos/..%2f..%2floja.db')).status, 404)
})

test('pedido usa preço do banco, reserva estoque e confirma uma vez só', async () => {
  const id = await produto('V1', 3)
  assert.match((await comprar(id, 4)).dados.erro, /insuficiente/)
  assert.equal((await comprar(id, 2)).dados.url, 'https://mp/pagar')
  const p = ultimo()
  assert.deepEqual([p.total, p.status, estoque(id)], [180.5, 'aguardando', 1])
  const itensMp = enviados.findLast(([c]) => c === '/checkout/preferences')[1].items
  assert.equal(itensMp.reduce((s, i) => s + i.unit_price * i.quantity, 0), 180.5)
  await pagar('10', { external_reference: String(p.id), status: 'approved', transaction_amount: 100 })
  assert.deepEqual([ultimo().status, /menor/.test(ultimo().atencao)], ['aguardando', true])
  await pagar('11', { external_reference: String(p.id), status: 'approved', transaction_amount: 180.5 })
  await pagar('11', { external_reference: String(p.id), status: 'approved', transaction_amount: 180.5 })
  assert.deepEqual([ultimo().status, estoque(id)], ['pago', 1])
  await pagar('12', { external_reference: String(p.id), status: 'approved', transaction_amount: 180.5 })
  assert.match(ultimo().atencao, /duplicidade/)
  assert.equal((await painel('status', { id: p.id, status: 'entregue' })).status, 400)
  assert.equal((await painel('etiqueta', { id: p.id })).status, 200)
  assert.equal((await painel('etiqueta', { id: p.id })).status, 400)
  assert.equal((await painel('status', { id: p.id, status: 'enviado', rastreio: 'BR1' })).status, 200)
  assert.equal((await painel('status', { id: p.id, status: 'cancelado' })).status, 400)
  const visto = (await chamar(`/api/pedido?token=${p.token}`)).dados
  assert.equal(visto.rastreio, 'BR1')
  assert.doesNotMatch(JSON.stringify(visto), /Ana|52998|atencao/)
})

test('pedido sem pagamento expira e devolve o estoque; pagamento atrasado reserva de novo', async () => {
  const id = await produto('E1', 1)
  await comprar(id, 1)
  const p = ultimo(), pago = { external_reference: String(p.id), status: 'approved', transaction_amount: p.total }
  banco.expirarPedidos()
  assert.equal(ultimo().status, 'aguardando')
  banco.rodar('update pedidos set criado_em = ? where id = ?', new Date(Date.now() - 3 * 3600_000).toISOString(), p.id)
  banco.expirarPedidos()
  assert.deepEqual([ultimo().status, estoque(id)], ['cancelado', 1])
  await painel('estoque', { id, qtd: -1, tipo: 'servico' })
  await pagar('20', pago)
  assert.deepEqual([ultimo().status, estoque(id), /sem estoque/.test(ultimo().atencao)], ['pago', 0, true])
  await painel('status', { id: p.id, status: 'cancelado' })
  assert.equal(estoque(id), 0) // nada foi baixado, nada volta
  await painel('estoque', { id, qtd: 1, tipo: 'entrada' })
  await comprar(id, 1)
  const q = ultimo()
  banco.cancelarPedido(q.id)
  await pagar('21', { ...pago, external_reference: String(q.id) })
  assert.deepEqual([ultimo().status, estoque(id)], ['pago', 0])
})

test('falha do Mercado Pago não prende o estoque', async () => {
  const id = await produto('F1', 1)
  mpNoAr = false
  const r = await comprar(id, 1)
  mpNoAr = true
  assert.deepEqual([r.status, estoque(id)], [500, 1])
})

test('peça sem medidas aparece na loja, mas não calcula frete', async () => {
  const id = await produto('M1', 1, { peso: null })
  assert.ok((await chamar('/api/vitrine')).dados.some((p) => p.id === id))
  assert.match((await chamar('/api/frete', { cep: '87113010', itens: [{ id, qtd: 1 }] })).dados.erro, /WhatsApp/)
})

test('conta: senha protegida, dados separados e saída', async () => {
  const nova = (email) => chamar('/api/conta/criar', { nome: 'Ana', email, senha: 'segredo123' })
  const a = await nova('Ana@X.com'), b = await nova('bia@x.com')
  assert.match(a.cookie, /HttpOnly; SameSite=Lax.*Secure/)
  assert.match((await nova('ana@x.com')).dados.erro, /já tem conta/)
  assert.doesNotMatch(JSON.stringify(banco.todos('select * from clientes')), /segredo123/)
  const de = (r) => ({ cookie: r.cookie.split(';')[0] })
  const id = await produto('C1', 1)
  await comprar(id, 1, de(a))
  assert.equal((await chamar('/api/conta/pedidos', undefined, de(a))).dados.length, 1)
  assert.equal((await chamar('/api/conta/pedidos', undefined, de(b))).dados.length, 0)
  assert.equal((await chamar('/api/conta/pedidos')).status, 400)
  assert.equal((await chamar('/api/conta', undefined, de(a))).dados.email, 'ana@x.com')
  assert.equal((await chamar('/api/conta/entrar', { email: 'ana@x.com', senha: 'errada123' })).status, 400)
  assert.equal((await chamar('/api/conta/entrar', { email: 'ana@x.com', senha: 'segredo123' })).status, 200)
  await chamar('/api/conta/sair', {}, de(a))
  assert.equal((await chamar('/api/conta', undefined, de(a))).dados, null)
  for (let i = 0; i < 8; i++) await chamar('/api/conta/entrar', { email: 'bia@x.com', senha: 'x' })
  assert.match((await chamar('/api/conta/entrar', { email: 'bia@x.com', senha: 'segredo123' })).dados.erro, /tentativas/)
})
