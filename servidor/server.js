// API da loja e do painel. As páginas são servidas pelo Caddy, que também confere a senha do painel.
import { createHash, randomBytes, randomUUID, scrypt, timingSafeEqual } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { promisify } from 'node:util'
import * as banco from './banco.js'
import { validarCliente } from './cliente.js'
import { cotar, etiquetar, rastrear } from './envio.js'

const { Aviso, DADOS, rodar, um } = banco
const SITE = process.env.SITE_URL
const CHAVE = process.env.PAINEL_CHAVE
if (!SITE || !CHAVE) throw Error('Faltam SITE_URL e PAINEL_CHAVE.')
const vendas = () => !!(process.env.MP_TOKEN && process.env.ME_TOKEN)
const igual = (a, b) => a.length === b.length && timingSafeEqual(a, b)
const sha = (t) => createHash('sha256').update(t).digest('hex')

// Contas dos clientes ----------------------------------------------------------

const cifrar = promisify(scrypt)
async function guardarSenha(senha) {
  const sal = randomBytes(16)
  return `${sal.toString('hex')}:${(await cifrar(senha, sal, 64)).toString('hex')}`
}
async function conferirSenha(senha, guardada) {
  const [sal, hash] = guardada.split(':').map((h) => Buffer.from(h, 'hex'))
  return igual(await cifrar(senha, sal, 64), hash)
}
const NINGUEM = await guardarSenha(randomUUID()) // mesmo tempo de resposta quando o e-mail não existe

const usos = new Map()
function limitar(chave, maximo, minutos) {
  const agora = Date.now(), u = usos.get(chave)
  if (!u || u.ate < agora) return void usos.set(chave, { n: 1, ate: agora + minutos * 60_000 })
  if (++u.n > maximo) throw new Aviso('Muitas tentativas. Aguarde alguns minutos.')
}

const cookie = (valor, idade) => `lion_sessao=${valor}; Path=/api; HttpOnly; SameSite=Lax; Max-Age=${idade}${SITE.startsWith('https') ? '; Secure' : ''}`
const sessao = (req) => /(?:^|; )lion_sessao=([\w-]+)/.exec(req.headers.cookie ?? '')?.[1] ?? ''
const quem = (req) => um('select c.* from sessoes s join clientes c on c.id = s.cliente_id where s.hash = ? and s.expira > ?', sha(sessao(req)), Date.now())
function exigir(req) {
  const c = quem(req)
  if (!c) throw new Aviso('Entre na sua conta de novo.')
  return c
}
function abrirSessao(cliente, res) {
  const token = randomBytes(32).toString('base64url')
  rodar('insert into sessoes values (?,?,?)', sha(token), cliente, Date.now() + 30 * 86400_000)
  res.setHeader('Set-Cookie', cookie(token, 30 * 86400))
}
const lerEmail = (e) => String(e ?? '').trim().toLowerCase().slice(0, 120)

// Venda ------------------------------------------------------------------------

function validarItens(itens) {
  const ok = Array.isArray(itens) && itens.length > 0 && itens.length <= 50 &&
    itens.every((i) => Number.isInteger(i?.id) && Number.isInteger(i?.qtd) && i.qtd > 0 && i.qtd <= 999)
  if (!ok) throw new Aviso('Carrinho inválido.')
  return itens
}
const mercadoPago = (caminho, opcoes) => fetch(`https://api.mercadopago.com/${caminho}`, {
  ...opcoes, headers: { Authorization: `Bearer ${process.env.MP_TOKEN}`, 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(20_000),
})

async function comprar(corpo, { req, ip }) {
  if (!vendas()) throw new Aviso('A compra pelo site ainda não está ativa. Fale com a gente pelo WhatsApp.')
  limitar(`pedido ${ip}`, 10, 60) // cada pedido reserva peças por até 2 horas
  const itens = validarItens(corpo.itens)
  const { cliente, erro } = validarCliente(corpo.cliente)
  if (!cliente) throw new Aviso(erro)
  // Preço e frete nunca vêm do navegador: o frete é cotado de novo e o preço sai do banco.
  const servico = (await cotar(cliente.cep, itens)).find((s) => s.id === corpo.servico)
  if (!servico) throw new Aviso('Esta forma de envio não está mais disponível. Calcule o frete de novo.')
  const p = banco.criarPedido(cliente, itens, servico, quem(req)?.id)
  try {
    const volta = `${SITE}/loja/?pedido=${p.token}`, [nome, ...resto] = cliente.nome.split(' ')
    const limite = new Date(Date.now() + 90 * 60_000).toISOString()
    const r = await mercadoPago('checkout/preferences', {
      method: 'POST',
      body: JSON.stringify({
        external_reference: String(p.id),
        items: [
          ...p.itens.map((i) => ({ id: String(i.produto_id), title: i.nome, quantity: i.qtd, unit_price: i.preco, currency_id: 'BRL' })),
          { id: 'frete', title: `Frete ${p.frete_nome}`, quantity: 1, unit_price: p.frete, currency_id: 'BRL' },
        ],
        payer: { name: nome, surname: resto.join(' '), email: cliente.email, identification: { type: 'CPF', number: cliente.cpf } },
        back_urls: { success: volta, pending: volta, failure: volta },
        auto_return: 'approved',
        notification_url: `${SITE}/api/mercadopago`,
        // Boleto leva dias para compensar e a reserva de estoque dura 2 horas.
        payment_methods: { excluded_payment_types: [{ id: 'ticket' }, { id: 'atm' }] },
        expires: true, expiration_date_to: limite, date_of_expiration: limite,
      }),
    })
    if (!r.ok) throw Error(`Mercado Pago ${r.status}: ${await r.text()}`)
    return { url: (await r.json()).init_point }
  } catch (e) {
    banco.cancelarPedido(p.id)
    throw e
  }
}

// O conteúdo do aviso não é confiável: só o id é usado, e o pagamento é consultado direto no Mercado Pago.
async function avisoPagamento(corpo, { q }) {
  const tipo = corpo.type ?? q.get('type') ?? q.get('topic')
  const id = String(corpo.data?.id ?? q.get('data.id') ?? q.get('id') ?? '')
  if (tipo !== 'payment' || !/^\d+$/.test(id)) return 'ignorado'
  const r = await mercadoPago(`v1/payments/${id}`)
  if (r.status === 404) return 'ignorado'
  if (!r.ok) throw Error(`Mercado Pago ${r.status} no pagamento ${id}`) // responde 500 e o Mercado Pago tenta de novo
  const p = await r.json()
  if (/^\d+$/.test(p.external_reference ?? '')) banco.registrarPagamento(Number(p.external_reference), id, p.status, p.transaction_amount)
  return 'ok'
}

const FOTO = { webp: 'image/webp', jpg: 'image/jpeg', png: 'image/png' }
async function receberFoto(bytes) {
  const tipo = bytes.toString('latin1', 0, 4) === 'RIFF' && bytes.toString('latin1', 8, 12) === 'WEBP' ? 'webp'
    : bytes.readUInt16BE(0) === 0xffd8 ? 'jpg' : bytes.toString('latin1', 1, 4) === 'PNG' ? 'png' : null
  if (!tipo) throw new Aviso('A foto precisa ser WebP, JPG ou PNG.')
  const nome = `${randomUUID()}.${tipo}`
  await writeFile(`${DADOS}/fotos/${nome}`, bytes)
  return `/api/fotos/${nome}`
}

// Rotas ------------------------------------------------------------------------

const rotas = {
  'GET /api/vitrine': () => banco.vitrine(),
  'GET /api/vendas': () => vendas(),
  'POST /api/frete': async ({ cep, itens }, { ip }) => {
    limitar(`frete ${ip}`, 60, 10)
    return (await cotar(cep, validarItens(itens))).map(({ pacotes, ...s }) => s)
  },
  'POST /api/comprar': comprar,
  'GET /api/pedido': (_, { q }) => banco.verPedido(q.get('token')),
  'POST /api/mercadopago': avisoPagamento,

  'GET /api/conta': (_, { req }) => {
    const c = quem(req)
    return c ? { email: c.email, dados: JSON.parse(c.dados) } : null
  },
  'POST /api/conta/criar': async ({ nome, email, senha }, { res, ip }) => {
    limitar(`criar ${ip}`, 10, 60)
    email = lerEmail(email)
    nome = String(nome ?? '').trim().slice(0, 120)
    if (!nome) throw new Aviso('Informe seu nome.')
    if (!/^\S+@\S+\.\S+$/.test(email)) throw new Aviso('E-mail inválido.')
    if (typeof senha !== 'string' || senha.length < 8 || senha.length > 200) throw new Aviso('A senha precisa ter pelo menos 8 caracteres.')
    const { changes, lastInsertRowid } = rodar('insert into clientes (email, senha, dados) values (?,?,?) on conflict do nothing',
      email, await guardarSenha(senha), JSON.stringify({ nome }))
    if (!changes) throw new Aviso('Este e-mail já tem conta. Entre com a sua senha.')
    abrirSessao(lastInsertRowid, res)
  },
  'POST /api/conta/entrar': async ({ email, senha }, { res, ip }) => {
    email = lerEmail(email)
    limitar(`entrar ${ip}`, 30, 15)
    limitar(`entrar ${ip} ${email}`, 8, 15)
    const c = um('select * from clientes where email = ?', email)
    if (!await conferirSenha(String(senha ?? '').slice(0, 200), c?.senha ?? NINGUEM) || !c) throw new Aviso('E-mail ou senha incorretos.')
    abrirSessao(c.id, res)
  },
  'POST /api/conta/sair': (_, { req, res }) => {
    rodar('delete from sessoes where hash = ?', sha(sessao(req)))
    res.setHeader('Set-Cookie', cookie('', 0))
  },
  'POST /api/conta/salvar': (dados, { req }) => {
    const c = exigir(req), texto = JSON.stringify(dados)
    if (Array.isArray(dados) || texto.length > 4000) throw new Aviso('Dados inválidos.')
    rodar('update clientes set dados = ? where id = ?', texto, c.id)
  },
  'GET /api/conta/pedidos': (_, { req }) => banco.meusPedidos(exigir(req).id),

  'GET /painel/api/produtos': () => banco.produtos(),
  'POST /painel/api/produto': (p) => banco.salvarProduto(p),
  'POST /painel/api/excluir': ({ id }) => banco.excluirProduto(id),
  'POST /painel/api/foto': (bytes) => receberFoto(bytes),
  'POST /painel/api/estoque': ({ id, qtd, tipo, obs }) => banco.moverEstoque(id, qtd, tipo, obs),
  'GET /painel/api/movimentos': (_, { q }) => banco.movimentos(Number(q.get('id'))),
  'GET /painel/api/pedidos': () => banco.pedidos(),
  'POST /painel/api/status': ({ id, status, rastreio }) => banco.mudarStatus(id, status, rastreio),
  'POST /painel/api/etiqueta': ({ id, nfe }) => etiquetar(id, nfe),
  'POST /painel/api/rastreio': ({ id }) => rastrear(id),
}

async function lerCorpo(req, limite) {
  const partes = []
  let n = 0
  for await (const p of req) {
    if ((n += p.length) > limite) throw new Aviso('Arquivo grande demais.')
    partes.push(p)
  }
  return Buffer.concat(partes)
}

export const servidor = createServer(async (req, res) => {
  const responder = (status, corpo) => {
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
    res.end(JSON.stringify(corpo ?? null))
  }
  try {
    const url = new URL(req.url, SITE)
    const nome = /^\/api\/fotos\/([\w-]+\.(webp|jpg|png))$/.exec(url.pathname)
    if (nome && req.method === 'GET') {
      const bytes = await readFile(`${DADOS}/fotos/${nome[1]}`).catch(() => null)
      if (!bytes) return responder(404, { erro: 'Foto não encontrada.' })
      res.writeHead(200, { 'Content-Type': FOTO[nome[2]], 'Cache-Control': 'public, max-age=31536000, immutable' })
      return res.end(bytes)
    }
    const rota = rotas[`${req.method} ${url.pathname}`]
    if (!rota) return responder(404, { erro: 'Endereço não encontrado.' })
    const painel = url.pathname.startsWith('/painel/')
    // O Caddy só põe esta chave depois de conferir usuário e senha.
    if (painel && !igual(Buffer.from(sha(req.headers['x-painel'] ?? '')), Buffer.from(sha(CHAVE)))) return responder(403, { erro: 'Acesso negado.' })
    const aviso = url.pathname === '/api/mercadopago'
    // Impede que outro site use a sessão do cliente ou do lojista.
    if (req.method === 'POST' && !aviso && req.headers.origin !== SITE) return responder(403, { erro: 'Acesso negado.' })
    let corpo = {}
    if (req.method === 'POST') {
      const foto = url.pathname === '/painel/api/foto'
      const bytes = await lerCorpo(req, foto ? 5e6 : 1e5)
      try { corpo = foto ? bytes : JSON.parse(bytes.toString() || '{}') } catch { throw new Aviso('Pedido inválido.') }
      if (!corpo || typeof corpo !== 'object') throw new Aviso('Pedido inválido.')
    }
    const ip = String(req.headers['x-forwarded-for'] ?? '').split(',').at(-1).trim()
    responder(200, await rota(corpo, { req, res, ip, q: url.searchParams }))
  } catch (e) {
    if (e instanceof Aviso) return responder(400, { erro: e.message })
    console.error(e)
    responder(500, { erro: 'Algo deu errado. Tente de novo em instantes.' })
  }
})

setInterval(() => {
  try {
    banco.expirarPedidos()
    rodar('delete from sessoes where expira < ?', Date.now())
    for (const [k, u] of usos) if (u.ate < Date.now()) usos.delete(k)
  } catch (e) { console.error(e) }
}, 10 * 60_000).unref()
servidor.listen(Number(process.env.PORT ?? 3002), process.env.HOST ?? '127.0.0.1')
