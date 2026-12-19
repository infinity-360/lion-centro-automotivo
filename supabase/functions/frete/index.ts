import { cotar, servir, validarItens } from '../_shared/lion.ts'

servir(async ({ cep, itens }) =>
  (await cotar(cep, validarItens(itens))).map(({ id, nome, preco, prazo }) => ({ id, nome, preco, prazo }))
)
