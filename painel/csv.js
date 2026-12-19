// Lê planilhas de anúncios (Mercado Livre, Nuvemshop, Excel) salvas como CSV.
const COLUNAS = {
  nome: ['titulo', 'nome', 'produto', 'title'],
  preco: ['preco', 'valor', 'price'],
  estoque: ['estoque', 'quantidade', 'stock', 'quantity'],
  sku: ['sku', 'codigo'],
  descricao: ['descricao', 'description'],
  marca: ['marca', 'brand'],
  categoria: ['categoria', 'category'],
  compatibilidade: ['compatibilidade', 'modelos'],
  fotos: ['foto', 'imagem', 'image', 'picture'],
  peso: ['peso'],
  altura: ['altura'],
  largura: ['largura'],
  comprimento: ['comprimento', 'profundidade'],
}
const limpar = (s) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim()

export function numero(texto) {
  let s = String(texto ?? '').replace(/[^\d.,-]/g, '')
  if (s.includes(',') && s.includes('.')) s = s.lastIndexOf(',') > s.lastIndexOf('.') ? s.replaceAll('.', '').replace(',', '.') : s.replaceAll(',', '')
  else if (s.includes(',')) s = s.replace(',', '.')
  else if (/^\d{1,3}(\.\d{3})+$/.test(s)) s = s.replaceAll('.', '') // "1.234" é mil duzentos e trinta e quatro
  return s === '' ? null : Number(s)
}

function linhas(texto) {
  const cabecalho = texto.slice(0, 5000)
  const sep = [';', '\t', ','].sort((a, b) => cabecalho.split(b).length - cabecalho.split(a).length)[0]
  const saida = [[]]
  let campo = '', aspas = false
  for (let i = 0; i < texto.length; i++) {
    const c = texto[i]
    if (aspas) {
      if (c !== '"') campo += c
      else if (texto[i + 1] === '"') { campo += '"'; i++ }
      else aspas = false
    } else if (c === '"') aspas = true
    else if (c === sep) { saida.at(-1).push(campo); campo = '' }
    else if (c === '\n') { saida.at(-1).push(campo); campo = ''; saida.push([]) }
    else if (c !== '\r') campo += c
  }
  saida.at(-1).push(campo)
  return saida
}

export function lerProdutos(texto) {
  const tudo = linhas(texto.replace(/^\uFEFF/, ''))
  const mapear = (linha) => Object.fromEntries(Object.entries(COLUNAS)
    .map(([campo, nomes]) => [campo, linha.findIndex((t) => nomes.some((n) => limpar(t).startsWith(n)))])
    .filter(([, i]) => i >= 0))
  // A planilha do Mercado Livre traz linhas de instrução antes do cabeçalho.
  const inicio = tudo.findIndex((l) => { const m = mapear(l); return 'nome' in m && 'preco' in m && m.nome !== m.preco })
  if (inicio < 0) throw Error('Não achei as colunas de título e preço na planilha.')
  const col = mapear(tudo[inicio])
  return tudo.slice(inicio + 1).map((l) => {
    const t = (c) => (l[col[c]] ?? '').trim()
    const positivo = (c) => { const n = numero(t(c)); return n > 0 ? n : null }
    const inteiro = (c) => { const n = positivo(c); return n && Math.ceil(n) }
    return {
      nome: t('nome'), preco: positivo('preco'), estoque: Math.max(0, Math.floor(numero(t('estoque')) || 0)), sku: t('sku') || null,
      descricao: t('descricao'), marca: t('marca'), categoria: t('categoria'), compatibilidade: t('compatibilidade'),
      fotos: t('fotos').split(/[\s,;|]+/).filter((u) => u.startsWith('https://')),
      peso: positivo('peso'), altura: inteiro('altura'), largura: inteiro('largura'), comprimento: inteiro('comprimento'),
    }
  }).filter((p) => p.nome && p.preco)
}
