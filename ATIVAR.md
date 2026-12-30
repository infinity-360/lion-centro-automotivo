# Como a loja funciona e o que falta ativar

O site oficial roda no VPS da Hostinger. Os produtos, clientes e pedidos ficam num banco no próprio servidor. A cópia no GitHub Pages é só demonstração. Nunca coloque senhas ou tokens nos arquivos do site.

| O quê | Onde fica no VPS |
|---|---|
| Páginas | `/srv/sites/lion` (`index.html`, `img`, `loja`, `painel`) |
| Servidor | `/srv/lojas/lion` (arquivos de `servidor/`), serviço `loja@lion` |
| Banco e fotos enviadas | `/srv/lojas/lion/dados` |
| Configuração e tokens | `/etc/lojas/lion.env` |
| Domínio e senha do painel | `/etc/caddy/lojas/lion.caddy` |
| Cópias diárias (o banco guarda 14 dias) | `/var/backups/lojas` |

- **Acesso ao painel:** para cadastrar um usuário ou trocar uma senha, rode `lion-painel-acesso` no VPS.
- **Publicar mudanças:** enviar para o GitHub não atualiza o domínio. Copie as páginas e os arquivos de `servidor/` para as pastas acima e rode `systemctl restart loja@lion`. Nunca copie por cima de `dados`.
- **Testes:** `node --test tests/*.mjs`

## 1. Frete (Melhor Envio)

1. Crie a conta da Lion e gere o token em **Integrações > Permissões de acesso**, com permissão de cotação, carrinho e rastreio. Anote a validade: quando vencer, o frete para.
2. No VPS, abra `nano /etc/lojas/lion.env` e preencha:
   - `ME_TOKEN`: o token.
   - `LOJA_IE`: a inscrição estadual, para envios com nota fiscal.
   - `ME_URL`: só para testar, com `https://sandbox.melhorenvio.com.br` e um token do sandbox.
3. Complete peso e medidas da embalagem de cada peça no painel. Sem isso, a peça aparece na loja, mas não calcula o frete.

## 2. Pagamento (Mercado Pago)

1. Em https://www.mercadopago.com.br/developers/panel, crie uma aplicação do tipo **Checkout Pro** na conta da Lion.
2. Em `/etc/lojas/lion.env`, preencha `MP_TOKEN` com o Access Token. Comece com o de teste e troque pelo de produção depois.
3. Rode `systemctl restart loja@lion`.

A compra pelo site só liga quando `MP_TOKEN` e `ME_TOKEN` estão preenchidos. Até lá, o carrinho termina no WhatsApp e nenhum pedido é criado. O aviso de pagamento já vai configurado em cada compra.

## 3. Peso, medidas e estoque pelo Mercado Livre

A página pública dos anúncios não mostra peso nem medidas da embalagem. Só a conta de vendedor da Lion libera esses dados.

1. Com a conta de vendedor da Lion, entre em https://developers.mercadolivre.com.br e crie um aplicativo:
   - **URI de redirect:** `https://lioncentroautomotivo.com.br/`
   - **Permissões:** só leitura.
2. Na pasta do site, rode `node importar-ml.mjs`, informe o ID e a chave secreta no terminal, abra o link, autorize e cole o endereço da página que abrir. Nada disso fica salvo.
3. Os produtos vão para `loja/produtos.csv`. O botão **Importar planilha** do painel cadastra só os SKUs novos: ele não atualiza peso, medidas ou estoque dos produtos que já estão no banco.

## 4. Antes de vender

- Faça uma compra real de valor baixo, do carrinho até a etiqueta, e estorne.
- Confira o estoque das peças: ele veio dos anúncios.
- Confirme os dados da empresa no rodapé da loja e em `servidor/envio.js` (remetente).
- A recuperação de senha dos clientes depende de um serviço de e-mail, que ainda não existe. Quem esquecer a senha pode comprar sem cadastro.
