import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.120.1/+esm'
import { SUPABASE_URL, SUPABASE_KEY } from './config.js'

const sb = createClient(SUPABASE_URL, SUPABASE_KEY)
const ok = ({ data, error }) => {
  if (!error) return data
  if (error.code === '23505') throw Error('Já existe um produto com este SKU.')
  if (error.code === '23514') throw Error('Confira os preços e, para publicar, preencha peso e dimensões.')
  throw Error(error.message)
}
// O Supabase devolve no máximo 1000 linhas por consulta.
async function todas(consulta) {
  const linhas = []
  for (let de = 0; ; de += 1000) {
    const lote = ok(await consulta().range(de, de + 999))
    linhas.push(...lote)
    if (lote.length < 1000) return linhas
  }
}
async function funcao(nome, body) {
  const { data, error } = await sb.functions.invoke(nome, { body })
  if (!error) return data
  const corpo = await error.context?.json?.().catch(() => null)
  throw Error(corpo?.erro ?? 'Sem conexão com a loja. Tente de novo.')
}

export default {
  logado: async () => {
    const { data: { session } } = await sb.auth.getSession()
    return !!session && ok(await sb.rpc('eh_lojista'))
  },
  async entrar(email, password) {
    const { error } = await sb.auth.signInWithPassword({ email, password })
    if (error) throw Error('E-mail ou senha incorretos.')
    if (!ok(await sb.rpc('eh_lojista'))) throw Error('Este usuário não tem acesso ao painel.')
  },
  sair: () => sb.auth.signOut(),

  vitrine: () => todas(() => sb.from('produtos').select('*').eq('ativo', true).order('id', { ascending: false })),
  produtos: () => todas(() => sb.from('produtos').select('*').order('id', { ascending: false })),
  async salvarProduto({ id, ...p }) {
    const q = id ? sb.from('produtos').update(p).eq('id', id) : sb.from('produtos').insert(p)
    return ok(await q.select('id').single()).id
  },
  excluirProduto: async (id) => ok(await sb.from('produtos').delete().eq('id', id)),
  async enviarFoto(blob) {
    const nome = `${crypto.randomUUID()}.webp`
    ok(await sb.storage.from('produtos').upload(nome, blob, { contentType: blob.type, cacheControl: '31536000' }))
    return sb.storage.from('produtos').getPublicUrl(nome).data.publicUrl
  },
  moverEstoque: async (id, qtd, tipo, obs = '') =>
    ok(await sb.rpc('mover_estoque', { p_produto: id, p_qtd: qtd, p_tipo: tipo, p_obs: obs })),
  movimentos: async (id) =>
    ok(await sb.from('movimentos').select('*').eq('produto_id', id).order('id', { ascending: false }).limit(50)),

  frete: (cep, itens) => funcao('frete', { cep, itens }),
  criarPedido: (p) => funcao('pedido', p),
  verPedido: async (token) => ok(await sb.rpc('ver_pedido', { p_token: token })),
  // shortcut: o painel mostra os 200 pedidos mais recentes; paginar quando passar disso.
  pedidos: async () =>
    ok(await sb.from('pedidos').select('*, itens:pedido_itens(*)').order('id', { ascending: false }).limit(200)),
  mudarStatus: async (id, status, rastreio = '') =>
    ok(await sb.rpc('mudar_status', { p_id: id, p_status: status, p_rastreio: rastreio })),
  etiqueta: (pedido, nfe) => funcao('envio', { acao: 'etiqueta', pedido, nfe }),
  rastreio: async (pedido) => (await funcao('envio', { acao: 'rastreio', pedido })).rastreio,
}
