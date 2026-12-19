export function cpfValido(cpf: string) {
  if (!/^\d{11}$/.test(cpf) || /^(\d)\1+$/.test(cpf)) return false
  const digito = (n: number) => {
    const soma = [...cpf.slice(0, n)].reduce((s, d, i) => s + Number(d) * (n + 1 - i), 0)
    return (soma * 10) % 11 % 10
  }
  return digito(9) === Number(cpf[9]) && digito(10) === Number(cpf[10])
}

// deno-lint-ignore no-explicit-any
export function validarCliente(c: any) {
  const texto = (v: unknown, max = 120) => String(v ?? '').trim().slice(0, max)
  const numeros = (v: unknown) => texto(v).replace(/\D/g, '')
  const cliente = {
    nome: texto(c?.nome), email: texto(c?.email), telefone: numeros(c?.telefone), cpf: numeros(c?.cpf),
    cep: numeros(c?.cep), endereco: texto(c?.endereco), numero: texto(c?.numero, 10), complemento: texto(c?.complemento),
    bairro: texto(c?.bairro), cidade: texto(c?.cidade), uf: texto(c?.uf, 2).toUpperCase(),
  }
  let erro = ''
  if (!cliente.nome.includes(' ')) erro = 'Informe nome e sobrenome.'
  else if (!/^\S+@\S+\.\S+$/.test(cliente.email)) erro = 'E-mail inválido.'
  else if (!/^\d{10,11}$/.test(cliente.telefone)) erro = 'Telefone inválido. Use DDD + número.'
  else if (!cpfValido(cliente.cpf)) erro = 'CPF inválido.'
  else if (cliente.cep.length !== 8) erro = 'CEP inválido.'
  else if (!cliente.endereco || !cliente.numero || !cliente.bairro || !cliente.cidade || cliente.uf.length !== 2) {
    erro = 'Preencha o endereço completo.'
  }
  return erro ? { erro } : { cliente }
}
