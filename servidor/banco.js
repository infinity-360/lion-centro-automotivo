// Banco da loja (SQLite do próprio Node). Estoque e pedidos só mudam pelas funções daqui.
import { mkdirSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'

export const DADOS = process.env.DADOS ?? new URL('dados/', import.meta.url).pathname.replace(/^\/(\w:)/, '$1')
mkdirSync(`${DADOS}/fotos`, { recursive: true })
export const db = new DatabaseSync(`${DADOS}/loja.db`)
db.exec(`
pragma journal_mode = wal;
pragma foreign_keys = on;
create table if not exists produtos (
  id integer primary key autoincrement,
  nome text not null check (length(trim(nome)) > 0),
  descricao text not null default '', compatibilidade text not null default '',
  categoria text not null default '', marca text not null default '',
  sku text unique,
  preco real not null check (preco > 0),
  preco_promocional real check (preco_promocional > 0 and preco_promocional < preco),
  estoque integer not null default 0 check (estoque >= 0),
  estoque_minimo integer not null default 0 check (estoque_minimo >= 0),
  peso real check (peso > 0), altura integer check (altura > 0),
  largura integer check (largura > 0), comprimento integer check (comprimento > 0),
  fotos text not null default '[]',
  ativo integer not null default 0
) strict;
create table if not exists clientes (
  id integer primary key autoincrement,
  email text not null unique, senha text not null, dados text not null
) strict;
create table if not exists sessoes (
  hash text primary key, cliente_id integer not null references clientes on delete cascade, expira integer not null
) strict;
create table if not exists pedidos (
  id integer primary key autoincrement,
  token text not null unique,
  cliente_id integer references clientes on delete set null,
  status text not null default 'aguardando' check (status in ('aguardando','pago','enviado','entregue','cancelado')),
  cliente text not null,
  subtotal real not null, frete real not null check (frete >= 0),
  frete_servico integer not null, frete_nome text not null, frete_prazo integer,
  total real not null,
  estoque_baixado integer not null default 1,
  mp_pagamento text,
  me_etiquetas text not null default '[]',
  rastreio text not null default '', atencao text not null default '',
  criado_em text not null
) strict;
create index if not exists pedidos_status on pedidos (status, criado_em);
create index if not exists pedidos_cliente on pedidos (cliente_id);
create table if not exists itens (
  pedido_id integer not null references pedidos on delete cascade,
  produto_id integer references produtos on delete set null,
  nome text not null, preco real not null, qtd integer not null check (qtd > 0)
) strict;
create index if not exists itens_pedido on itens (pedido_id);
create table if not exists movimentos (
  id integer primary key autoincrement,
  produto_id integer not null references produtos on delete cascade,
  qtd integer not null check (qtd <> 0),
  tipo text not null check (tipo in ('entrada','servico','ajuste','venda','cancelamento')),
  pedido_id integer references pedidos on delete set null,
  obs text not null default '', criado_em text not null
) strict;
create index if not exists movimentos_produto on movimentos (produto_id, id);
`)

// Erro cuja mensagem pode aparecer na tela.
export class Aviso extends Error {}

export const um = (sql, ...v) => db.prepare(sql).get(...v)
export const todos = (sql, ...v) => db.prepare(sql).all(...v)
export const rodar = (sql, ...v) => db.prepare(sql).run(...v)
const centavos = (n) => Math.round(n * 100) / 100
const agora = () => new Date().toISOString()

function transacao(acao) {
  db.exec('begin immediate')
  try {
    const r = acao()
    db.exec('commit')
    return r
  } catch (e) {
    db.exec('rollback')
    throw e
  }
}

// Produtos -------------------------------------------------------------------

const produto = (p) => ({ ...p, fotos: JSON.parse(p.fotos), ativo: !!p.ativo })
export const vitrine = () => todos('select * from produtos where ativo = 1 order by id desc').map(produto)
export const produtos = () => todos('select * from produtos order by id desc').map(produto)

// O estoque fica de fora: salvar o cadastro não pode apagar uma venda que acabou de acontecer.
export function salvarProduto(p) {
  const texto = (c, max = 200) => String(p[c] ?? '').trim().slice(0, max)
  const num = (c) => p[c] == null || p[c] === '' ? null : Number(p[c])
  const fotos = Array.isArray(p.fotos) ? p.fotos.map(String) : []
  if (!fotos.every((f) => /^(https:\/\/|\.\.\/img\/|\/api\/fotos\/)/.test(f))) throw new Aviso('Foto inválida.')
  const d = {
    nome: texto('nome'), descricao: texto('descricao', 20000), compatibilidade: texto('compatibilidade', 2000),
    categoria: texto('categoria'), marca: texto('marca'), sku: texto('sku') || null,
    preco: num('preco'), preco_promocional: num('preco_promocional'), estoque_minimo: num('estoque_minimo') ?? 0,
    peso: num('peso'), altura: num('altura'), largura: num('largura'), comprimento: num('comprimento'),
    fotos: JSON.stringify(fotos), ativo: p.ativo ? 1 : 0,
  }
  if (Object.values(d).some(Number.isNaN)) throw new Aviso('Confira os números do cadastro.')
  const campos = Object.keys(d)
  try {
    if (!p.id) return Number(rodar(`insert into produtos (${campos}) values (${campos.map(() => '?')})`, ...Object.values(d)).lastInsertRowid)
    if (!rodar(`update produtos set ${campos.map((c) => `${c} = ?`)} where id = ?`, ...Object.values(d), p.id).changes) throw new Aviso('Produto não encontrado.')
    return p.id
  } catch (e) {
    if (/UNIQUE/.test(e.message)) throw new Aviso('Já existe um produto com este SKU.')
    if (/constraint|cannot store/i.test(e.message)) throw new Aviso('Confira nome, preços, peso e medidas. As medidas são em centímetros inteiros.')
    throw e
  }
}
export const excluirProduto = (id) => { rodar('delete from produtos where id = ?', id) }

function mover(id, qtd, tipo, obs = '', pedido = null) {
  if (!rodar('update produtos set estoque = estoque + ? where id = ? and estoque + ? >= 0', qtd, id, qtd).changes) throw new Aviso('Estoque insuficiente.')
  rodar('insert into movimentos (produto_id, qtd, tipo, pedido_id, obs, criado_em) values (?,?,?,?,?,?)', id, qtd, tipo, pedido, obs, agora())
}
export function moverEstoque(id, qtd, tipo, obs) {
  if (!['entrada', 'servico', 'ajuste'].includes(tipo) || !Number.isInteger(qtd) || !qtd) throw new Aviso('Movimentação inválida.')
  transacao(() => mover(id, qtd, tipo, String(obs ?? '').slice(0, 200)))
}
export const movimentos = (id) => todos('select * from movimentos where produto_id = ? order by id desc limit 50', id)

// Pedidos --------------------------------------------------------------------

const itensDe = (id) => todos('select * from itens where pedido_id = ?', id)
export const pedido = (id) => {
  const p = um('select * from pedidos where id = ?', id)
  return p && { ...p, cliente: JSON.parse(p.cliente), me_etiquetas: JSON.parse(p.me_etiquetas), itens: itensDe(p.id) }
}
// shortcut: o painel mostra os 200 pedidos mais recentes; paginar quando passar disso.
export const pedidos = () => todos('select id from pedidos order by id desc limit 200').map((p) => pedido(p.id))

// Reserva o estoque ao criar o pedido; expirarPedidos() devolve se não houver pagamento.
export function criarPedido(cliente, carrinho, frete, clienteId = null) {
  const qtds = new Map()
  for (const { id, qtd } of carrinho) qtds.set(id, (qtds.get(id) ?? 0) + qtd)
  return pedido(transacao(() => {
    const id = Number(rodar(`insert into pedidos (token, cliente_id, cliente, subtotal, frete, frete_servico, frete_nome, frete_prazo, total, criado_em)
      values (?,?,?,0,?,?,?,?,0,?)`, randomUUID(), clienteId, JSON.stringify(cliente), frete.preco, frete.id, frete.nome, frete.prazo ?? null, agora()).lastInsertRowid)
    let subtotal = 0
    for (const [produtoId, qtd] of qtds) {
      const p = um('select * from produtos where id = ? and ativo = 1', produtoId)
      if (!p) throw new Aviso('Há um produto indisponível no carrinho.')
      if (p.estoque < qtd) throw new Aviso(`Estoque insuficiente: ${p.nome}`)
      const preco = p.preco_promocional ?? p.preco
      mover(produtoId, -qtd, 'venda', '', id)
      rodar('insert into itens values (?,?,?,?,?)', id, produtoId, p.nome, preco, qtd)
      subtotal += preco * qtd
    }
    rodar('update pedidos set subtotal = ?, total = ? where id = ?', centavos(subtotal), centavos(subtotal + frete.preco), id)
    return id
  }))
}

function cancelar(id) {
  const p = pedido(id)
  if (!['aguardando', 'pago'].includes(p?.status)) throw new Aviso('Este pedido não pode ser cancelado.')
  if (p.estoque_baixado) for (const i of p.itens) if (i.produto_id) mover(i.produto_id, i.qtd, 'cancelamento', '', id)
  rodar("update pedidos set status = 'cancelado', estoque_baixado = 0 where id = ?", id)
}
export const cancelarPedido = (id) => transacao(() => cancelar(id))
export function expirarPedidos() {
  const limite = new Date(Date.now() - 2 * 3600_000).toISOString()
  for (const { id } of todos("select id from pedidos where status = 'aguardando' and criado_em < ?", limite)) cancelarPedido(id)
}

// Chamada pelo aviso do Mercado Pago, que pode repetir a mesma notificação várias vezes.
export const registrarPagamento = (id, pagamento, status, valor) => transacao(() => {
  const p = pedido(id)
  if (!p) return
  const atencao = (t) => rodar('update pedidos set atencao = ? where id = ?', t, id)
  if (['refunded', 'charged_back'].includes(status) && p.mp_pagamento === pagamento) atencao('Pagamento estornado no Mercado Pago')
  if (status !== 'approved' || p.mp_pagamento === pagamento) return
  if (p.mp_pagamento) return void atencao(`Pagamento em duplicidade: ${pagamento}`)
  if (valor < p.total) return void atencao(`Pagamento com valor menor: ${pagamento}`)
  if (p.status === 'cancelado') {
    // Pagou depois de expirar: tenta reservar de novo.
    const falta = p.itens.some((i) => !i.produto_id || um('select estoque from produtos where id = ?', i.produto_id).estoque < i.qtd)
    if (!falta) for (const i of p.itens) mover(i.produto_id, -i.qtd, 'venda', '', id)
    rodar('update pedidos set estoque_baixado = ?, atencao = ? where id = ?', falta ? 0 : 1, falta ? 'Pago após expirar e sem estoque: repor ou estornar' : '', id)
  }
  rodar("update pedidos set status = 'pago', mp_pagamento = ? where id = ?", pagamento, id)
})

export function mudarStatus(id, status, rastreio) {
  if (status === 'cancelado') return cancelarPedido(id)
  const atual = um('select status from pedidos where id = ?', id)?.status
  if (!['pago>enviado', 'enviado>enviado', 'enviado>entregue'].includes(`${atual}>${status}`)) throw new Aviso('Mudança de status não permitida.')
  rodar("update pedidos set status = ?, rastreio = coalesce(nullif(?, ''), rastreio) where id = ?", status, String(rastreio ?? '').slice(0, 200), id)
}

// Só quem tem o link (token) vê, e sem dados pessoais nem anotações internas.
export function verPedido(token) {
  const p = um('select id, status, total, frete, frete_nome, rastreio from pedidos where token = ?', String(token))
  return p ? { ...p, itens: itensDe(p.id).map(({ nome, preco, qtd }) => ({ nome, preco, qtd })) } : null
}
export const meusPedidos = (cliente) =>
  todos('select id, token, status, total, rastreio, criado_em from pedidos where cliente_id = ? order by id desc', cliente)
