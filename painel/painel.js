import { api, DEMO, esc, foto, precoAtual, reais, semAcento } from '../loja/api.js'
import { lerProdutos } from './csv.js'

const $ = (s) => document.querySelector(s)
$('#demo').hidden = !DEMO
const data = (d) => new Date(d).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })
let corpo

// Roda uma ação do painel travando o botão e mostrando o erro, se houver.
async function fazer(botao, acao) {
  botao.disabled = true
  try { await acao() } catch (e) { alert(e.message) } finally { botao.disabled = false }
}

function telaEntrar() {
  $('#app').innerHTML = `<main class="entrar caixa"><h1 style="margin-bottom:1rem">Painel da Lion</h1>
    <form id="login">${DEMO ? '<p>Na demonstração não é preciso senha.</p>' : `
      <label>E-mail<input name="email" type="email" autocomplete="username" required></label>
      <label>Senha<input name="senha" type="password" autocomplete="current-password" required></label>`}
      <button class="btn">Entrar</button></form></main>`
  $('#login').onsubmit = (e) => {
    e.preventDefault()
    const f = e.target
    fazer(f.querySelector('button'), async () => { await api.entrar(f.email?.value, f.senha?.value); abrir() })
  }
}

function abrir() {
  $('#app').innerHTML = `<div class="painel"><nav class="lado">
    <a class="logo" href="../loja/"><img src="../img/logo.jpg" alt="">LION</a>
    <a href="#produtos">Produtos</a><a href="#pedidos">Pedidos</a>
    <button class="link" id="sair">Sair</button></nav><main class="corpo"></main></div>`
  corpo = $('.corpo')
  $('#sair').onclick = async () => { await api.sair(); telaEntrar() }
  onhashchange = rota
  rota()
}

async function rota() {
  const [tela, id] = (location.hash.slice(1) || 'produtos').split('/')
  document.querySelectorAll('.lado a').forEach((a) => a.classList.toggle('on', a.hash === `#${tela}` || (tela === 'produto' && a.hash === '#produtos')))
  corpo.innerHTML = '<p>Carregando…</p>'
  try {
    if (tela === 'pedidos') await telaPedidos()
    else if (tela === 'produto') await telaProduto(Number(id))
    else await telaProdutos()
  } catch (e) { corpo.innerHTML = `<p class="erro">${esc(e.message)}</p>` }
  scrollTo(0, 0)
}

// Produtos -------------------------------------------------------------------

const baixo = (p) => p.estoque <= p.estoque_minimo
const semFrete = (p) => !(p.peso && p.altura && p.largura && p.comprimento)

async function telaProdutos() {
  const produtos = await api.produtos()
  corpo.innerHTML = `<div class="cab"><h1>Produtos</h1>
      <label class="btn sec" style="position:relative">Importar planilha<input type="file" id="csv" accept=".csv,text/csv" style="position:absolute;inset:0;opacity:0;cursor:pointer"></label>
      <a class="btn" href="#produto/0">Adicionar produto</a></div>
    <div class="cab"><input id="busca" type="search" placeholder="Buscar por nome, SKU ou carro" aria-label="Buscar" style="flex:1;margin:0">
      <label class="check"><input type="checkbox" id="baixo">Só estoque baixo</label></div>
    <div class="rola"><table><thead><tr><th></th><th>Produto</th><th>Estoque</th><th>Preço</th><th>Na loja</th></tr></thead><tbody></tbody></table></div>`
  const listar = () => {
    const termo = semAcento($('#busca').value)
    const achados = produtos.filter((p) => semAcento(`${p.nome} ${p.sku} ${p.compatibilidade}`).includes(termo) && (!$('#baixo').checked || baixo(p)))
    corpo.querySelector('tbody').innerHTML = achados.map((p) => `<tr><td><div class="mini">${foto(p.fotos[0])}</div></td>
      <td><a href="#produto/${p.id}"><b>${esc(p.nome)}</b></a><br><span class="mut">${esc(p.sku)}</span></td>
      <td>${p.estoque} ${baixo(p) ? '<span class="sel al">baixo</span>' : ''}</td><td>${reais(precoAtual(p))}</td>
      <td>${p.ativo ? '<span class="sel ok">Publicado</span>' : `<span class="sel">${semFrete(p) ? 'Falta peso e medidas' : 'Oculto'}</span>`}</td></tr>`).join('')
      || '<tr><td colspan="5">Nenhum produto encontrado.</td></tr>'
  }
  $('#busca').oninput = $('#baixo').onchange = listar
  listar()
  $('#csv').onchange = (e) => importar(e.target, produtos)
}

async function importar(campo, existentes) {
  try {
    const bytes = await campo.files[0].arrayBuffer()
    let texto
    try { texto = new TextDecoder('utf-8', { fatal: true }).decode(bytes) } catch { texto = new TextDecoder('windows-1252').decode(bytes) } // Excel em português
    const todos = lerProdutos(texto)
    const skus = new Set(existentes.map((p) => p.sku).filter(Boolean))
    const novos = todos.filter((p) => !p.sku || (!skus.has(p.sku) && skus.add(p.sku)))
    if (!confirm(`${novos.length} produtos novos (${todos.length - novos.length} já cadastrados serão pulados). Importar?\n\nOs que não têm peso e medidas entram ocultos, porque sem isso não há como calcular o frete.`)) return
    const erros = []
    for (const [i, { estoque, ...p }] of novos.entries()) {
      corpo.innerHTML = `<p>Importando ${i + 1} de ${novos.length}. Não feche esta página.</p>`
      try {
        const id = await api.salvarProduto({ ...p, preco_promocional: null, estoque_minimo: 0, ativo: !semFrete(p) })
        if (estoque) await api.moverEstoque(id, estoque, 'entrada', 'Importação')
      } catch (e) { erros.push(`${p.nome}: ${e.message}`) }
    }
    alert(`${novos.length - erros.length} produtos importados.${erros.length ? `\n\nCom problema:\n${erros.slice(0, 10).join('\n')}` : ''}`)
    rota()
  } catch (e) { alert(e.message) } finally { campo.value = '' }
}

async function reduzir(arquivo) {
  const img = await createImageBitmap(arquivo).catch(() => { throw Error(`${arquivo.name} não é uma imagem válida.`) })
  const escala = Math.min(1, (DEMO ? 600 : 1200) / Math.max(img.width, img.height))
  const tela = Object.assign(document.createElement('canvas'), { width: Math.round(img.width * escala), height: Math.round(img.height * escala) })
  tela.getContext('2d').drawImage(img, 0, 0, tela.width, tela.height)
  return new Promise((certo) => tela.toBlob(certo, 'image/webp', 0.85))
}

const TIPOS = { entrada: 'Entrada (compra de peças)', servico: 'Saída: usada em serviço', ajuste: 'Ajuste de contagem', venda: 'Venda na loja', cancelamento: 'Pedido cancelado' }

async function telaProduto(id) {
  const produtos = await api.produtos()
  const p = id ? produtos.find((x) => x.id === id) : { fotos: [], ativo: true, estoque_minimo: 0 }
  if (!p) throw Error('Produto não encontrado.')
  const fotos = [...p.fotos]
  const v = (c) => esc(p[c])
  const categorias = [...new Set(produtos.map((x) => x.categoria).filter(Boolean))]
  corpo.innerHTML = `<div class="cab"><h1>${id ? 'Editar produto' : 'Novo produto'}</h1><a href="#produtos">Voltar</a></div>
  <form id="produto">
    <section class="caixa"><h2>Nome e descrição</h2><div class="campos">
      <label>Nome<input name="nome" value="${v('nome')}" required maxlength="200"></label>
      <label>Descrição<textarea name="descricao" rows="6">${v('descricao')}</textarea></label>
      <label>Carros compatíveis<input name="compatibilidade" value="${v('compatibilidade')}" placeholder="Ex.: Peugeot 308 THP 2012 a 2019, Citroën C4 Lounge"></label></div></section>
    <section class="caixa"><h2>Fotos</h2><div class="fotos"></div>
      <label>Enviar fotos<input type="file" id="arquivos" accept="image/*" multiple></label></section>
    <section class="caixa"><h2>Preço</h2><div class="campos">
      <label class="c3">Preço de venda (R$)<input name="preco" type="number" step="0.01" min="0.01" value="${v('preco')}" required></label>
      <label class="c3">Preço promocional (R$)<input name="preco_promocional" type="number" step="0.01" min="0.01" value="${v('preco_promocional')}"></label></div></section>
    <section class="caixa"><h2>Códigos e categoria</h2><div class="campos">
      <label class="c2">SKU ou código original<input name="sku" value="${v('sku')}"></label>
      <label class="c2">Marca<input name="marca" value="${v('marca')}"></label>
      <label class="c2">Categoria<input name="categoria" value="${v('categoria')}" list="cats"></label>
      <datalist id="cats">${categorias.map((c) => `<option>${esc(c)}</option>`).join('')}</datalist></div></section>
    <section class="caixa"><h2>Estoque</h2><div class="campos">
      ${id ? `<p class="c3">Em estoque<br><b style="font-size:1.4rem">${p.estoque}</b></p>` : '<label class="c3">Quantidade inicial<input name="inicial" type="number" min="0" step="1" value="0" required></label>'}
      <label class="c3">Avisar quando chegar a<input name="estoque_minimo" type="number" min="0" step="1" value="${v('estoque_minimo')}" required></label></div></section>
    <section class="caixa"><h2>Peso e medidas da embalagem</h2><p class="mut" style="margin-bottom:.7rem">Usados para calcular o frete. São obrigatórios para publicar.</p><div class="campos">
      <label class="c3">Peso (kg)<input name="peso" type="number" step="0.001" min="0.001" value="${v('peso')}"></label>
      <label class="c3">Altura (cm)<input name="altura" type="number" step="1" min="1" value="${v('altura')}"></label>
      <label class="c3">Largura (cm)<input name="largura" type="number" step="1" min="1" value="${v('largura')}"></label>
      <label class="c3">Comprimento (cm)<input name="comprimento" type="number" step="1" min="1" value="${v('comprimento')}"></label></div></section>
    <section class="caixa"><label class="check"><input type="checkbox" name="ativo" ${p.ativo ? 'checked' : ''}>Mostrar na loja</label></section>
    <div class="salvar"><button class="btn">Salvar</button>${id ? '<button type="button" class="link" id="excluir">Excluir produto</button>' : ''}</div></form>
  ${id ? `<section class="caixa"><h2>Movimentar estoque</h2><form id="mov" class="campos">
      <label class="c2">Tipo<select name="tipo"><option value="entrada">${TIPOS.entrada}</option><option value="servico">${TIPOS.servico}</option><option value="ajuste">${TIPOS.ajuste}</option></select></label>
      <label class="c2"><span id="rq">Quantidade</span><input name="qtd" type="number" step="1" min="1" required></label>
      <label class="c2">Observação<input name="obs" maxlength="200"></label><div><button class="btn sec">Registrar</button></div></form>
    <div class="rola" style="margin-top:1rem"><table><tbody>${(await api.movimentos(id)).map((m) => `<tr><td>${data(m.criado_em)}</td><td>${TIPOS[m.tipo]}</td>
      <td><b>${m.qtd > 0 ? '+' : ''}${m.qtd}</b></td><td>${esc(m.obs)}</td></tr>`).join('') || '<tr><td>Nenhuma movimentação ainda.</td></tr>'}</tbody></table></div></section>` : ''}`

  const verFotos = () => {
    $('.fotos').innerHTML = fotos.map((f, i) => `<figure>${foto(f)}${i ? `<button type="button" class="link" data-capa="${i}">Usar de capa</button>` : '<b>Capa</b><br>'}
      <button type="button" class="link" data-tirar="${i}">Remover</button></figure>`).join('')
    $('.fotos').querySelectorAll('[data-capa]').forEach((b) => { b.onclick = () => { fotos.unshift(...fotos.splice(b.dataset.capa, 1)); verFotos() } })
    $('.fotos').querySelectorAll('[data-tirar]').forEach((b) => { b.onclick = () => { fotos.splice(b.dataset.tirar, 1); verFotos() } })
  }
  verFotos()
  const form = $('#produto'), salvar = form.querySelector('.salvar .btn')
  $('#arquivos').onchange = (e) => fazer(salvar, async () => {
    for (const a of e.target.files) { fotos.push(await api.enviarFoto(await reduzir(a))); verFotos() }
    e.target.value = ''
  })
  form.onsubmit = (e) => {
    e.preventDefault()
    const d = Object.fromEntries(new FormData(form))
    const num = (c) => d[c] === '' ? null : Number(d[c])
    const novo = {
      nome: d.nome.trim(), descricao: d.descricao, compatibilidade: d.compatibilidade.trim(), categoria: d.categoria.trim(), marca: d.marca.trim(),
      sku: d.sku.trim() || null, preco: num('preco'), preco_promocional: num('preco_promocional'), estoque_minimo: num('estoque_minimo'),
      peso: num('peso'), altura: num('altura'), largura: num('largura'), comprimento: num('comprimento'), fotos, ativo: form.ativo.checked,
    }
    fazer(salvar, async () => {
      if (novo.preco_promocional && novo.preco_promocional >= novo.preco) throw Error('O preço promocional precisa ser menor que o preço de venda.')
      if (novo.ativo && semFrete(novo)) throw Error('Para mostrar na loja, preencha peso e medidas. Ou desmarque "Mostrar na loja".')
      const salvo = await api.salvarProduto(id ? { ...novo, id } : novo)
      if (Number(d.inicial)) await api.moverEstoque(salvo, Number(d.inicial), 'entrada', 'Estoque inicial')
      location.hash = 'produtos'
    })
  }
  if (!id) return
  $('#excluir').onclick = (e) => {
    if (confirm(`Excluir "${p.nome}" e o histórico de estoque? Isso não pode ser desfeito. Para só tirar da loja, desmarque "Mostrar na loja".`)) {
      fazer(e.target, async () => { await api.excluirProduto(id); location.hash = 'produtos' })
    }
  }
  const mov = $('#mov')
  mov.tipo.onchange = () => {
    const ajuste = mov.tipo.value === 'ajuste'
    $('#rq').textContent = ajuste ? 'Quantidade contada' : 'Quantidade'
    mov.qtd.min = ajuste ? 0 : 1
  }
  mov.onsubmit = (e) => {
    e.preventDefault()
    const tipo = mov.tipo.value, n = Number(mov.qtd.value)
    const qtd = tipo === 'ajuste' ? n - p.estoque : tipo === 'servico' ? -n : n
    if (!qtd) return alert('A contagem já bate com o estoque.')
    fazer(mov.querySelector('button'), async () => { await api.moverEstoque(id, qtd, tipo, mov.obs.value); await rota() })
  }
}

// Pedidos --------------------------------------------------------------------

const STATUS = { aguardando: 'Aguardando pagamento', pago: 'Pago, a enviar', enviado: 'Enviado', entregue: 'Entregue', cancelado: 'Cancelado' }

async function telaPedidos() {
  const pedidos = await api.pedidos()
  corpo.innerHTML = `<div class="cab"><h1>Pedidos</h1><select id="filtro" aria-label="Filtrar" style="width:auto;margin:0"><option value="">Todos</option>
    ${Object.entries(STATUS).map(([k, t]) => `<option value="${k}">${t}</option>`).join('')}</select></div><div id="lista"></div>`
  const listar = () => {
    const achados = pedidos.filter((p) => !$('#filtro').value || p.status === $('#filtro').value)
    $('#lista').innerHTML = achados.map((p) => {
      const c = p.cliente
      return `<section class="caixa" data-id="${p.id}"><div class="cab" style="margin-bottom:.6rem"><h2 style="margin:0 auto 0 0">Pedido nº ${p.id} · ${reais(p.total)}</h2>
        <span class="sel ${p.status === 'pago' ? 'ok' : ''}">${STATUS[p.status]}</span></div>
        ${p.atencao ? `<p class="erro">Atenção: ${esc(p.atencao)}</p>` : ''}
        <p class="mut">${data(p.criado_em)}${p.mp_pagamento ? ` · Mercado Pago ${esc(p.mp_pagamento)}` : ''}</p>
        ${p.itens.map((i) => `<p>${i.qtd} × ${esc(i.nome)} · ${reais(i.preco)}</p>`).join('')}
        <p style="margin-top:.6rem"><b>${esc(c.nome)}</b> · CPF ${esc(c.cpf)} · <a href="https://wa.me/55${esc(c.telefone.replace(/\D/g, ''))}" target="_blank" rel="noopener">${esc(c.telefone)}</a> · ${esc(c.email)}</p>
        <p>${esc(`${c.endereco}, ${c.numero} ${c.complemento} - ${c.bairro}, ${c.cidade}/${c.uf}, ${c.cep}`)}</p>
        <p>Envio: ${esc(p.frete_nome)} (${reais(p.frete)})${p.rastreio ? ` · Rastreio ${esc(p.rastreio)}` : ''}</p>
        <div class="linha" style="margin-top:.9rem">
        ${p.status === 'pago' && !p.me_etiquetas.length ? '<button class="btn" data-acao="etiqueta">Enviar para o Melhor Envio</button>' : ''}
        ${p.me_etiquetas.length && p.status === 'pago' ? '<a class="btn sec" href="https://melhorenvio.com.br/carrinho" target="_blank" rel="noopener">Comprar etiqueta</a>' : ''}
        ${p.status === 'pago' ? '<button class="btn sec" data-acao="enviado">Marcar como enviado</button>' : ''}
        ${p.status === 'enviado' ? '<button class="btn sec" data-acao="entregue">Marcar como entregue</button>' : ''}
        ${['aguardando', 'pago'].includes(p.status) ? '<button class="link" data-acao="cancelado">Cancelar pedido</button>' : ''}</div></section>`
    }).join('') || '<p>Nenhum pedido por aqui.</p>'
    $('#lista').querySelectorAll('[data-acao]').forEach((b) => {
      b.onclick = () => fazer(b, () => agir(pedidos.find((p) => p.id === Number(b.closest('[data-id]').dataset.id)), b.dataset.acao))
    })
  }
  $('#filtro').onchange = listar
  listar()
}

async function agir(p, acao) {
  if (acao === 'etiqueta') {
    const nfe = prompt('Chave da NF-e (44 números). Deixe em branco para enviar com declaração de conteúdo.')
    if (nfe === null) return
    await api.etiqueta(p.id, nfe)
    alert('Pronto. Agora compre a etiqueta no carrinho do Melhor Envio.')
  } else if (acao === 'enviado') {
    const achado = p.me_etiquetas.length ? await api.rastreio(p.id).catch(() => '') : ''
    const rastreio = prompt('Código de rastreio:', achado)
    if (rastreio === null) return
    await api.mudarStatus(p.id, 'enviado', rastreio.trim())
  } else {
    const aviso = acao === 'cancelado' && p.status === 'pago' ? 'As peças voltam ao estoque, mas o dinheiro NÃO é devolvido automaticamente: faça o estorno no Mercado Pago.' : 'As peças voltam ao estoque.'
    if (acao === 'cancelado' && !confirm(`Cancelar o pedido ${p.id}? ${aviso}`)) return
    await api.mudarStatus(p.id, acao)
  }
  await rota()
}

if (await api.logado().catch(() => false)) abrir()
else telaEntrar()
