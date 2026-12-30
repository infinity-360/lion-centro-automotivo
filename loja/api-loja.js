// Loja de verdade: conversa com servidor/server.js. O painel usa /painel/api, protegido pela senha do servidor.
async function chamar(caminho, corpo) {
  const r = await fetch(caminho, corpo === undefined ? undefined : {
    method: 'POST', body: corpo instanceof Blob ? corpo : JSON.stringify(corpo),
  }).catch(() => { throw Error('Sem conexão com a loja. Tente de novo.') })
  const dados = await r.json().catch(() => null)
  if (!r.ok) throw Error(dados?.erro ?? 'Sem conexão com a loja. Atualize a página.')
  return dados
}
const loja = (rota, corpo) => chamar(`/api/${rota}`, corpo)
const painel = (rota, corpo) => chamar(`/painel/api/${rota}`, corpo)

export default {
  vendas: () => loja('vendas'),
  vitrine: () => loja('vitrine'),
  frete: (cep, itens) => loja('frete', { cep, itens }),
  criarPedido: (p) => loja('comprar', p),
  verPedido: (token) => loja(`pedido?token=${encodeURIComponent(token)}`),

  conta: () => loja('conta'),
  entrarConta: (email, senha) => loja('conta/entrar', { email, senha }),
  criarConta: (nome, email, senha) => loja('conta/criar', { nome, email, senha }),
  sairConta: () => loja('conta/sair', {}),
  salvarConta: (dados) => loja('conta/salvar', dados),
  meusPedidos: () => loja('conta/pedidos'),

  logado: async () => true,
  produtos: () => painel('produtos'),
  salvarProduto: (p) => painel('produto', p),
  excluirProduto: (id) => painel('excluir', { id }),
  enviarFoto: (blob) => painel('foto', blob),
  moverEstoque: (id, qtd, tipo, obs) => painel('estoque', { id, qtd, tipo, obs }),
  movimentos: (id) => painel(`movimentos?id=${id}`),
  pedidos: () => painel('pedidos'),
  mudarStatus: (id, status, rastreio) => painel('status', { id, status, rastreio }),
  etiqueta: (id, nfe) => painel('etiqueta', { id, nfe }),
  rastreio: (id) => painel('rastreio', { id }),
}
