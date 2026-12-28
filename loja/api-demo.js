// Modo demonstração: tudo fica só neste navegador. Pode ser apagado quando o Supabase estiver configurado.
import { lerProdutos } from '../painel/csv.js'

// Se importar-ml.mjs já gerou a planilha, a demonstração usa os produtos reais.
const planilha = await fetch(new URL('produtos.csv', import.meta.url)).then((r) => r.ok ? r.text() : null)
const reais = planilha && lerProdutos(planilha).map((p, i) => ({ ...p, id: i + 1, preco_promocional: null, estoque_minimo: 0, ativo: true }))
const CHAVE = reais ? 'lion-demo-ml2' : 'lion-demo'
const CONTA = 'lion-demo-conta'
const ex = (id, nome, categoria, compatibilidade, preco, estoque, peso, preco_promocional = null) => ({
  id, nome: `${nome} (exemplo)`, categoria, compatibilidade, preco, preco_promocional, estoque, peso,
  descricao: 'Produto fictício, só para demonstração.', marca: 'Marca exemplo', sku: `EX-${id}`,
  estoque_minimo: 2, altura: 15, largura: 25, comprimento: 30, fotos: [], ativo: true,
})
const inicial = () => ({
  produtos: reais || [
    ex(1, 'Kit de embreagem', 'Embreagem', 'Peugeot 307, 308, Citroën C4', 890, 4, 8),
    ex(2, 'Jogo de pastilhas dianteiras', 'Freios', 'Peugeot 208, 2008, Citroën C3', 189.9, 12, 2, 159.9),
    ex(3, 'Bomba de alta pressão', 'Motor', 'Peugeot 308 THP, 408 THP, DS4', 1490, 2, 3),
    ex(4, 'Amortecedor dianteiro', 'Suspensão', 'Citroën C4 Lounge', 429, 6, 5),
    ex(5, 'Filtro de óleo', 'Filtros', 'Peugeot 208, 308, Citroën C4', 39.9, 30, 0.3),
    ex(6, 'Válvula termostática', 'Arrefecimento', 'Peugeot 207, 307, Citroën C3', 219, 0, 0.6),
  ],
  pedidos: [], movimentos: [],
})
const ler = () => JSON.parse(localStorage.getItem(CHAVE)) ?? inicial()
function mudar(acao) {
  const d = ler(), r = acao(d)
  try { localStorage.setItem(CHAVE, JSON.stringify(d)) } catch { throw Error('A demonstração encheu o espaço do navegador. Use menos fotos.') }
  return r
}
const proximo = (lista) => Math.max(0, ...lista.map((x) => x.id)) + 1
function mover(d, produto_id, qtd, tipo, obs = '') {
  const p = d.produtos.find((x) => x.id === produto_id)
  if (!p) return
  if (p.estoque + qtd < 0) throw Error(`Estoque insuficiente: ${p.nome}`)
  p.estoque += qtd
  d.movimentos.unshift({ id: proximo(d.movimentos), produto_id, qtd, tipo, obs, criado_em: new Date().toISOString() })
}
function fretes(cep, itens) {
  if (!/^\d{8}$/.test(cep)) throw Error('CEP inválido.')
  const kg = itens.reduce((s, i) => s + i.qtd * (ler().produtos.find((p) => p.id === i.id)?.peso ?? 1), 0)
  const longe = cep[0] === '8' ? 1 : 1.8
  return [
    { id: 1, nome: 'Econômico (simulado)', preco: Math.round((18 + kg * 3) * longe * 100) / 100, prazo: Math.round(5 * longe) },
    { id: 2, nome: 'Expresso (simulado)', preco: Math.round((29 + kg * 5) * longe * 100) / 100, prazo: Math.round(2 * longe) },
  ]
}

export default {
  logado: async () => sessionStorage.getItem(CHAVE) === '1',
  entrar: async () => sessionStorage.setItem(CHAVE, '1'),
  sair: async () => sessionStorage.removeItem(CHAVE),
  // A senha digitada não é conferida nem guardada.
  conta: async () => {
    const email = localStorage.getItem(CONTA), dados = ler().contas?.[email]
    return dados ? { email, dados } : null
  },
  entrarConta: async (email) => {
    if (!ler().contas?.[email]) throw Error('Conta não encontrada nesta demonstração. Crie uma conta primeiro.')
    localStorage.setItem(CONTA, email)
  },
  criarConta: async (nome, email) => {
    mudar((d) => {
      d.contas ??= {}
      if (d.contas[email]) throw Error('Este e-mail já tem conta. Entre ou recupere a senha.')
      d.contas[email] = { nome }
    })
    localStorage.setItem(CONTA, email)
  },
  sairConta: async () => localStorage.removeItem(CONTA),
  salvarConta: async (dados) => mudar((d) => { d.contas[localStorage.getItem(CONTA)] = dados }),
  meusPedidos: async () => ler().pedidos.filter((p) => p.conta && p.conta === localStorage.getItem(CONTA)),
  recuperarSenha: async () => { throw Error('Na demonstração qualquer senha entra.') },
  trocarSenha: async () => {},

  vitrine: async () => ler().produtos.filter((p) => p.ativo),
  produtos: async () => ler().produtos,
  salvarProduto: async (p) => mudar((d) => {
    if (p.sku && d.produtos.some((x) => x.sku === p.sku && x.id !== p.id)) throw Error('Já existe um produto com este SKU.')
    if (p.id) {
      Object.assign(d.produtos.find((x) => x.id === p.id), p)
      return p.id
    }
    const id = proximo(d.produtos)
    d.produtos.unshift({ ...p, id, estoque: 0 })
    return id
  }),
  excluirProduto: async (id) => mudar((d) => { d.produtos = d.produtos.filter((p) => p.id !== id) }),
  enviarFoto: (blob) => new Promise((certo, erro) => {
    const r = new FileReader()
    r.onload = () => certo(r.result)
    r.onerror = erro
    r.readAsDataURL(blob)
  }),
  moverEstoque: async (id, qtd, tipo, obs) => mudar((d) => mover(d, id, qtd, tipo, obs)),
  movimentos: async (id) => ler().movimentos.filter((m) => m.produto_id === id).slice(0, 50),
  frete: async (cep, itens) => fretes(cep, itens),
  criarPedido: async ({ cliente, itens, servico }) => mudar((d) => {
    const f = fretes(cliente.cep, itens).find((x) => x.id === servico)
    const token = crypto.randomUUID()
    const linhas = itens.map(({ id, qtd }) => {
      const p = d.produtos.find((x) => x.id === id)
      mover(d, id, -qtd, 'venda')
      return { produto_id: id, nome: p.nome, preco: p.preco_promocional ?? p.preco, qtd }
    })
    const subtotal = linhas.reduce((s, i) => s + i.preco * i.qtd, 0)
    d.pedidos.unshift({
      id: proximo(d.pedidos), token, conta: localStorage.getItem(CONTA), status: 'pago', cliente, itens: linhas, subtotal, frete: f.preco, frete_nome: f.nome,
      frete_prazo: f.prazo, total: subtotal + f.preco, me_etiquetas: [], rastreio: '', atencao: '', criado_em: new Date().toISOString(),
    })
    return { url: `?pedido=${token}` }
  }),
  verPedido: async (token) => ler().pedidos.find((p) => p.token === token),
  pedidos: async () => ler().pedidos,
  mudarStatus: async (id, status, rastreio) => mudar((d) => {
    const p = d.pedidos.find((x) => x.id === id)
    if (status === 'cancelado') p.itens.forEach((i) => mover(d, i.produto_id, i.qtd, 'cancelamento'))
    Object.assign(p, { status, rastreio: rastreio || p.rastreio })
  }),
  etiqueta: async (id) => mudar((d) => { d.pedidos.find((p) => p.id === id).me_etiquetas = ['demo'] }),
  rastreio: async () => 'DEMO123456BR',
}
