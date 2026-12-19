// node --test tests/
import test from 'node:test'
import assert from 'node:assert/strict'
import { lerProdutos, numero } from '../painel/csv.js'

test('preços em formato brasileiro e americano', () => {
  assert.deepEqual(['R$ 1.234,56', '1234.56', '1,234.56', '1.234', '39,9', ''].map(numero), [1234.56, 1234.56, 1234.56, 1234, 39.9, null])
})

test('pula instruções, respeita aspas e ignora linhas sem preço', () => {
  const p = lerProdutos('\uFEFFEdite seus anúncios\nSKU;Título;Preço;Quantidade;Descrição;Fotos\n' +
    'A1;"Kit; ""original""";"1.890,00";3;"linha 1\nlinha 2";https://x/1.jpg, javascript:alert(1)\n;Sem preço;;1;;\n')
  assert.equal(p.length, 1)
  assert.deepEqual([p[0].nome, p[0].preco, p[0].estoque, p[0].sku, p[0].descricao, p[0].fotos],
    ['Kit; "original"', 1890, 3, 'A1', 'linha 1\nlinha 2', ['https://x/1.jpg']])
})

test('avisa quando a planilha não tem as colunas', () => {
  assert.throws(() => lerProdutos('a,b\n1,2'), /título e preço/)
})
