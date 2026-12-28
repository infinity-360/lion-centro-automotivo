import { api, DEMO, esc, foto, precoAtual, reais, semAcento } from './api.js'

const $ = (s) => document.querySelector(s)
const tela = $('#tela')
$('#demo').hidden = !DEMO
// A demonstração não deve aparecer no Google.
if (DEMO) document.head.insertAdjacentHTML('beforeend', '<meta name="robots" content="noindex">')

let produtos = [], categoria = '', conta = null
let carrinho = JSON.parse(localStorage.getItem('lion-carrinho')) ?? []
let cep = localStorage.getItem('lion-cep') ?? ''

function guardar() {
  localStorage.setItem('lion-carrinho', JSON.stringify(carrinho))
  $('#qtd').textContent = carrinho.reduce((s, i) => s + i.qtd, 0)
}
const achar = (id) => produtos.find((p) => p.id === Number(id))
const preco = (p) => `<p class="preco">${p.preco_promocional ? `<s>${reais(p.preco)}</s>` : ''}${reais(precoAtual(p))}</p>`
const numeros = (s) => s.replace(/\D/g, '')

function lista() {
  const termos = semAcento($('#busca').value).split(/\s+/).filter(Boolean)
  const achados = produtos.filter((p) => {
    const texto = semAcento([p.nome, p.sku, p.marca, p.categoria, p.compatibilidade].join(' '))
    return (!categoria || p.categoria === categoria) && termos.every((t) => texto.includes(t))
  })
  const categorias = [...new Set(produtos.map((p) => p.categoria).filter(Boolean))].sort()
  tela.innerHTML = `
    <div class="filtros"><h1>Peças Peugeot, Citroën e DS</h1>
      <select id="cat" aria-label="Categoria"><option value="">Todas as categorias</option>
        ${categorias.map((c) => `<option ${c === categoria ? 'selected' : ''}>${esc(c)}</option>`).join('')}</select></div>
    ${achados.length ? '' : '<p>Nenhum produto encontrado. Fale com a gente pelo WhatsApp que ajudamos a achar a peça.</p>'}
    <div class="grade">${achados.map((p) => `
      <a class="prod" href="#p/${p.id}"><div class="img">${foto(p.fotos[0], p.nome)}</div>
        <div class="txt"><h3>${esc(p.nome)}</h3><span class="mut">${esc(p.compatibilidade)}</span>
        ${p.estoque ? preco(p) : '<p class="preco mut">Esgotado</p>'}</div></a>`).join('')}</div>`
  $('#cat').onchange = (e) => { categoria = e.target.value; lista() }
}

function detalhe(id) {
  const p = achar(id)
  if (!p) {
    tela.innerHTML = '<p style="padding:3rem 0">Produto não encontrado. <a href="#">Ver todos</a></p>'
    return
  }
  const duvida = encodeURIComponent(`Olá! Esta peça serve no meu carro? ${p.nome} (${p.sku ?? p.id}). Meu chassi é: `)
  tela.innerHTML = `
    <p style="padding-top:1.2rem"><a href="#">← Todos os produtos</a></p>
    <div class="detalhe"><div><div class="grande">${foto(p.fotos[0], p.nome)}</div>
      ${p.fotos.length > 1 ? `<div class="minis">${p.fotos.map((f, i) => `<button data-i="${i}" aria-label="Foto ${i + 1}">${foto(f)}</button>`).join('')}</div>` : ''}</div>
    <div><h1>${esc(p.nome)}</h1>
      <p class="mut">${[p.marca, p.sku && `Cód. ${p.sku}`].filter(Boolean).map(esc).join(' · ')}</p>
      ${preco(p)}
      ${p.compatibilidade ? `<p><b>Serve em:</b> ${esc(p.compatibilidade)}</p>` : ''}
      <p><a href="https://wa.me/5544997203355?text=${duvida}" target="_blank" rel="noopener">Confirmar compatibilidade pelo chassi</a></p>
      ${p.estoque ? `
      <form id="add" class="linha" style="margin:1.2rem 0 .4rem"><label>Quantidade<input name="qtd" type="number" min="1" max="${p.estoque}" value="1" required></label>
        <button class="btn">Adicionar ao carrinho</button></form><p class="mut">${p.estoque} em estoque</p>
      <form id="calc" class="linha" style="margin-top:1.2rem"><label>Calcular frete<input name="cep" inputmode="numeric" placeholder="CEP" value="${esc(cep)}" pattern="\\d{5}-?\\d{3}" required></label>
        <button class="btn sec">Calcular</button></form><div id="fretes" aria-live="polite"></div>` : '<p class="erro">Esgotado no momento.</p>'}
      <div class="desc">${esc(p.descricao)}</div></div></div>`
  tela.querySelectorAll('.minis button').forEach((b) => {
    b.onclick = () => { $('.grande').innerHTML = foto(p.fotos[b.dataset.i], p.nome) }
  })
  if (!p.estoque) return
  $('#add').onsubmit = (e) => {
    e.preventDefault()
    const item = carrinho.find((i) => i.id === p.id) ?? carrinho[carrinho.push({ id: p.id, qtd: 0 }) - 1]
    item.qtd = Math.min(item.qtd + Number(e.target.qtd.value), p.estoque)
    guardar()
    location.hash = 'carrinho'
  }
  $('#calc').onsubmit = async (e) => {
    e.preventDefault()
    const opcoes = await buscarFrete(e.target.cep.value, [{ id: p.id, qtd: Number($('#add').qtd.value) || 1 }], $('#fretes'))
    if (opcoes) $('#fretes').innerHTML = opcoes.map((o) => `<p class="opcao">${rotulo(o)}</p>`).join('')
  }
}

const rotulo = (o) => `<span>${esc(o.nome)}<br><span class="mut">até ${o.prazo} dias úteis após a postagem</span></span><b>${reais(o.preco)}</b>`

async function buscarFrete(valor, itens, destino) {
  cep = numeros(valor)
  localStorage.setItem('lion-cep', cep)
  destino.innerHTML = '<p class="mut">Calculando…</p>'
  try {
    const opcoes = await api.frete(cep, itens)
    if (opcoes.length) return opcoes
    destino.innerHTML = '<p class="erro">Nenhuma transportadora atende este CEP com estes itens. Fale com a gente pelo WhatsApp.</p>'
  } catch (e) {
    destino.innerHTML = `<p class="erro">${esc(e.message)}</p>`
  }
}

const CAMPOS_ENTREGA = `
  <label class="c2">CEP<input name="cep" inputmode="numeric" autocomplete="postal-code" pattern="\\d{5}-?\\d{3}" required></label>
  <label class="c4">Endereço<input name="endereco" autocomplete="address-line1" required maxlength="120"></label>
  <label class="c2">Número<input name="numero" required maxlength="10"></label>
  <label class="c4">Complemento<input name="complemento" maxlength="120"></label>
  <label class="c2">Bairro<input name="bairro" required maxlength="120"></label>
  <label class="c3">Cidade<input name="cidade" required maxlength="120"></label>
  <label class="c1">UF<input name="uf" required pattern="[A-Za-z]{2}" maxlength="2"></label>`
const CAMPOS_PESSOAIS = `
  <label>Nome completo<input name="nome" autocomplete="name" required maxlength="120"></label>
  <label class="c3">E-mail<input name="email" type="email" autocomplete="email" required maxlength="120"></label>
  <label class="c3">WhatsApp<input name="telefone" type="tel" autocomplete="tel-national" required></label>
  <label class="c3">CPF<input name="cpf" inputmode="numeric" pattern="\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}" required></label>`
const preencher = (form, dados) => {
  for (const [k, v] of Object.entries(dados)) if (k !== 'servico' && form[k]) form[k].value = v ?? ''
}
function preencherEndereco(form) {
  const valor = numeros(form.cep.value)
  if (valor.length !== 8) return
  fetch(`https://viacep.com.br/ws/${valor}/json/`).then((r) => r.json()).then((c) => {
    if (c.erro || numeros(form.cep.value) !== valor) return
    form.endereco.value = c.logradouro || form.endereco.value
    form.bairro.value = c.bairro || form.bairro.value
    form.cidade.value = c.localidade
    form.uf.value = c.uf
  }).catch(() => {}) // sem ViaCEP o cliente digita o endereço
}

const meusDados = () => conta ? { cep, ...conta.dados, email: conta.email } : { cep }

function telaCarrinho(dados = meusDados()) {
  // Tira o que saiu de linha e limita ao estoque atual.
  carrinho = carrinho.filter((i) => achar(i.id)?.estoque).map((i) => ({ ...i, qtd: Math.min(i.qtd, achar(i.id).estoque) }))
  guardar()
  if (!carrinho.length) {
    tela.innerHTML = '<div style="padding:3rem 0"><h1>Seu carrinho está vazio</h1><p><a href="#">Ver produtos</a></p></div>'
    return
  }
  const subtotal = carrinho.reduce((s, i) => s + precoAtual(achar(i.id)) * i.qtd, 0)
  let servico = null
  tela.innerHTML = `
    <form class="compra" id="compra"><div>
      <div class="caixa"><h2>Seu carrinho</h2>${carrinho.map((i) => {
        const p = achar(i.id)
        return `<div class="item"><div>${foto(p.fotos[0])}</div><div class="n">${esc(p.nome)}<br><b>${reais(precoAtual(p))}</b></div>
          <input type="number" min="1" max="${p.estoque}" value="${i.qtd}" data-id="${p.id}" aria-label="Quantidade de ${esc(p.nome)}">
          <button type="button" class="link" data-tirar="${p.id}">Remover</button></div>`
      }).join('')}</div>
      <div class="caixa"><h2>Entrega</h2><div class="campos">
${CAMPOS_ENTREGA}</div>
        <div id="fretes" aria-live="polite"><p class="mut" style="margin-top:.8rem">Informe o CEP para ver as formas de envio.</p></div></div>
      <div class="caixa"><h2>Seus dados</h2>${conta ? '' : '<p class="mut" style="margin-bottom:.8rem">Já é cliente? <a href="#conta/carrinho">Entre na sua conta</a> ou siga sem cadastro.</p>'}<div class="campos">
${CAMPOS_PESSOAIS}</div></div>
    </div><div class="caixa"><h2>Resumo</h2>
      <div class="totais"><span>Produtos</span><span>${reais(subtotal)}</span></div>
      <div class="totais"><span>Frete</span><span id="vfrete">a calcular</span></div>
      <div class="totais f"><span>Total</span><span id="vtotal">${reais(subtotal)}</span></div>
      <button class="btn" id="pagar" style="width:100%" disabled>${DEMO ? 'Simular pagamento' : 'Pagar com Mercado Pago'}</button>
      <p class="mut" style="margin-top:.7rem">Pix ou cartão, no ambiente seguro do Mercado Pago.</p><p class="erro" id="erro" role="alert"></p></div></form>`
  const form = $('#compra')
  preencher(form, dados)
  const refazer = () => telaCarrinho(Object.fromEntries(new FormData(form)))

  form.querySelectorAll('[data-id]').forEach((c) => {
    c.onchange = () => {
      carrinho.find((i) => i.id === Number(c.dataset.id)).qtd = Math.max(1, Math.floor(Number(c.value)) || 1)
      refazer()
    }
  })
  form.querySelectorAll('[data-tirar]').forEach((b) => {
    b.onclick = () => {
      carrinho = carrinho.filter((i) => i.id !== Number(b.dataset.tirar))
      refazer()
    }
  })

  async function verFretes() {
    const valor = numeros(form.cep.value)
    servico = null
    $('#pagar').disabled = true
    $('#vfrete').textContent = 'a calcular'
    $('#vtotal').textContent = reais(subtotal)
    if (valor.length !== 8) return
    const opcoes = await buscarFrete(valor, carrinho, $('#fretes'))
    if (!opcoes || !form.isConnected || numeros(form.cep.value) !== valor) return
    $('#fretes').innerHTML = opcoes.map((o) => `<label class="opcao"><input type="radio" name="servico" value="${o.id}" required>${rotulo(o)}</label>`).join('')
    $('#fretes').onchange = (e) => {
      servico = opcoes.find((o) => o.id === Number(e.target.value))
      $('#vfrete').textContent = reais(servico.preco)
      $('#vtotal').textContent = reais(subtotal + servico.preco)
      $('#pagar').disabled = false
    }
  }
  form.cep.onchange = () => { verFretes(); preencherEndereco(form) }
  verFretes()
  if (!form.endereco.value) preencherEndereco(form)

  form.onsubmit = async (e) => {
    e.preventDefault()
    const { servico: _, ...cliente } = Object.fromEntries(new FormData(form))
    cliente.cep = numeros(cliente.cep)
    $('#pagar').disabled = true
    $('#erro').textContent = ''
    try {
      const { url } = await api.criarPedido({ cliente, itens: carrinho, servico: servico.id })
      if (conta && !conta.dados.endereco) await api.salvarConta(cliente).catch(console.error)
      carrinho = []
      guardar()
      location.href = url
    } catch (erro) {
      $('#erro').textContent = erro.message
      $('#pagar').disabled = false
    }
  }
}

const STATUS = {
  aguardando: 'Aguardando a confirmação do pagamento', pago: 'Pagamento confirmado, estamos separando seu pedido',
  enviado: 'Pedido enviado', entregue: 'Pedido entregue', cancelado: 'Pedido cancelado',
}
async function telaPedido(token) {
  const p = await api.verPedido(token).catch(() => null)
  tela.innerHTML = !p ? '<p style="padding:3rem 0">Pedido não encontrado. <a href="./">Ir para a loja</a></p>' : `
    <div class="caixa" style="max-width:640px;margin:2rem auto"><h1>Pedido nº ${p.id}</h1><p style="margin:.5rem 0 1rem"><b>${STATUS[p.status]}</b></p>
    ${p.rastreio ? `<p>Código de rastreio: <b>${esc(p.rastreio)}</b></p>` : ''}
    ${p.itens.map((i) => `<div class="totais"><span>${i.qtd} × ${esc(i.nome)}</span><span>${reais(i.preco * i.qtd)}</span></div>`).join('')}
    <div class="totais"><span>Frete ${esc(p.frete_nome)}</span><span>${reais(p.frete)}</span></div>
    <div class="totais f"><span>Total</span><span>${reais(p.total)}</span></div>
    <p class="mut">Guarde o link desta página para acompanhar o pedido.</p><p><a href="./">Voltar à loja</a></p></div>`
  if (p?.status === 'aguardando') setTimeout(() => telaPedido(token), 10000)
}

// Envia o formulário travando o botão e mostrando o resultado no próprio formulário.
function aoEnviar(form, acao) {
  form.onsubmit = async (e) => {
    e.preventDefault()
    const botao = form.querySelector('.btn'), aviso = form.querySelector('[role=status]')
    botao.disabled = true
    aviso.textContent = ''
    aviso.className = ''
    try { aviso.textContent = await acao(form) ?? '' } catch (erro) {
      aviso.className = 'erro'
      aviso.textContent = erro.message
    }
    botao.disabled = false
  }
}

function telaEntrar(voltar) {
  const abrir = async () => {
    conta = await api.conta()
    if (!conta) return 'Quase lá! Abra o link que enviamos ao seu e-mail para confirmar a conta. Se já tinha conta, entre ou recupere a senha.'
    history.replaceState(null, '', `#${voltar === 'carrinho' ? 'carrinho' : 'conta'}`)
    rota()
  }
  tela.innerHTML = `<div class="contas">
    <form class="caixa" id="entrar"><h2>Entrar</h2>
      <label>E-mail<input name="email" type="email" autocomplete="username" required></label>
      <label>Senha<input name="senha" type="password" autocomplete="current-password" required></label>
      <button class="btn">Entrar</button> <button type="button" class="link" id="esqueci">Esqueci a senha</button><p role="status"></p></form>
    <form class="caixa" id="criar"><h2>Criar conta</h2>
      <label>Nome completo<input name="nome" autocomplete="name" required maxlength="120"></label>
      <label>E-mail<input name="email" type="email" autocomplete="username" required maxlength="120"></label>
      <label>Senha<input name="senha" type="password" autocomplete="new-password" minlength="8" required></label>
      <p class="mut">${DEMO ? 'Demonstração: a senha não é conferida nem guardada.' : 'Pelo menos 8 caracteres, com letras e números.'}</p>
      <button class="btn">Criar conta</button><p role="status"></p></form></div>`
  const entrar = $('#entrar'), email = (f) => f.email.value.trim().toLowerCase()
  aoEnviar(entrar, async (f) => { await api.entrarConta(email(f), f.senha.value); return abrir() })
  aoEnviar($('#criar'), async (f) => { await api.criarConta(f.nome.value.trim(), email(f), f.senha.value); return abrir() })
  $('#esqueci').onclick = async (e) => {
    if (!entrar.email.reportValidity()) return
    const aviso = entrar.querySelector('[role=status]')
    e.target.disabled = true
    try {
      await api.recuperarSenha(email(entrar))
      aviso.className = ''
      aviso.textContent = 'Se este e-mail tiver conta, você vai receber um link para criar uma nova senha.'
    } catch (erro) {
      aviso.className = 'erro'
      aviso.textContent = erro.message
    }
    e.target.disabled = false
  }
}

function telaSenha() {
  tela.innerHTML = conta ? `<div class="contas"><form class="caixa" id="nova"><h2>Criar nova senha</h2>
      <label>Nova senha<input name="senha" type="password" autocomplete="new-password" minlength="8" required></label>
      <button class="btn">Salvar senha</button><p role="status"></p></form></div>`
    : '<p style="padding:3rem 0">Este link expirou ou já foi usado. <a href="#conta">Pedir outro</a></p>'
  if (conta) aoEnviar($('#nova'), async (f) => { await api.trocarSenha(f.senha.value); location.hash = 'conta' })
}

async function telaConta(voltar) {
  if (!conta) return telaEntrar(voltar)
  tela.innerHTML = `<div class="filtros"><h1>Minha conta</h1><span>${esc(conta.email)} <button class="link" id="sair">Sair</button></span></div>
    <div class="caixa"><h2>Meus pedidos</h2><div id="pedidos"><p class="mut">Carregando…</p></div></div>
    <form class="caixa" id="dados"><h2>Meus dados</h2><p class="mut" style="margin-bottom:.8rem">Já vêm preenchidos na sua próxima compra.</p>
      <div class="campos">${CAMPOS_PESSOAIS}${CAMPOS_ENTREGA}</div><button class="btn" style="margin-top:1rem">Salvar</button><p role="status"></p></form>`
  const form = $('#dados')
  preencher(form, meusDados())
  form.email.readOnly = true // é o e-mail do login
  form.cep.onchange = () => preencherEndereco(form)
  aoEnviar(form, async () => {
    const dados = Object.fromEntries(new FormData(form))
    await api.salvarConta(dados)
    conta.dados = dados
    return 'Dados salvos.'
  })
  $('#sair').onclick = async () => { await api.sairConta(); conta = null; rota() }
  const lista = $('#pedidos')
  try {
    const pedidos = await api.meusPedidos()
    lista.innerHTML = pedidos.length ? pedidos.map((p) => `<a class="opcao" href="?pedido=${esc(p.token)}">
      <span>Pedido nº ${p.id} · ${new Date(p.criado_em).toLocaleDateString('pt-BR')}<br><span class="mut">${STATUS[p.status]}${p.rastreio ? ` · Rastreio ${esc(p.rastreio)}` : ''}</span></span>
      <b>${reais(p.total)}</b></a>`).join('') : '<p class="mut">Você ainda não fez pedidos com esta conta.</p>'
  } catch {
    lista.innerHTML = '<p class="erro">Não foi possível carregar seus pedidos. Atualize a página.</p>'
  }
}

function rota() {
  const [tipo, id] = location.hash.slice(1).split('/')
  if (tipo === 'p') detalhe(id)
  else if (tipo === 'carrinho') telaCarrinho()
  else if (tipo === 'conta') telaConta(id)
  else if (tipo === 'senha') telaSenha()
  else lista()
  scrollTo(0, 0)
}

guardar()
const params = new URLSearchParams(location.search)
const token = params.get('pedido')
if (token) {
  telaPedido(token)
  addEventListener('hashchange', () => location.replace(location.pathname + location.hash))
  $('#busca').hidden = true
} else {
  try {
    [produtos, conta] = await Promise.all([api.vitrine(), api.conta().catch(() => null)])
    // Volta dos links de e-mail: ?conta (confirmação) e ?senha (recuperação).
    const volta = ['conta', 'senha'].find((t) => params.has(t))
    if (volta) history.replaceState(null, '', `${location.pathname}#${volta}`)
    rota()
    addEventListener('hashchange', rota)
    $('#busca').oninput = () => {
      if (location.hash.length > 1) location.hash = ''
      else lista()
    }
  } catch (e) {
    console.error(e)
    tela.innerHTML = '<p class="erro" style="padding:3rem 0">Não foi possível carregar os produtos. Atualize a página.</p>'
  }
}
