// Primeira carga: node semear.js PASTA-DO-SITE. Só age com o banco vazio, então nunca apaga o que a loja editou.
import { readFile } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'
import { moverEstoque, produtos, salvarProduto } from './banco.js'

if (produtos().length) {
  console.log('O banco já tem produtos. Nada foi alterado.')
} else {
  const site = process.argv[2]
  const { lerProdutos } = await import(pathToFileURL(`${site}/painel/csv.js`))
  const lista = lerProdutos(await readFile(`${site}/loja/produtos.csv`, 'utf8'))
  // De trás para a frente: a loja mostra primeiro o cadastro mais novo.
  for (const p of lista.reverse()) {
    const id = salvarProduto({ ...p, ativo: true })
    if (p.estoque) moverEstoque(id, p.estoque, 'entrada', 'Carga inicial do Mercado Livre')
  }
  console.log(`${lista.length} produtos cadastrados.`)
}
