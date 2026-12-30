# Como ativar a loja

Enquanto `loja/config.js` estiver vazio, a loja e o painel rodam em modo demonstração. Nunca coloque senhas ou tokens nos arquivos do site.

## 1. Banco, login e fotos (Supabase)

1. Crie o projeto em https://supabase.com, na região São Paulo.
2. Na pasta do site, rode um por vez (troque `REF` pelo código do projeto):

   ```powershell
   npx supabase login
   npx supabase link --project-ref REF
   npx supabase db push
   npx supabase functions deploy --use-api
   ```

3. Contas dos clientes, em **Authentication**:
   - **Sign In / Providers:** deixe ligados o cadastro aberto ("Allow new users to sign up") e "Confirm email". Em **Email**, exija senha de 8 caracteres, com letras e números. Quem se cadastra na loja não entra no painel: isso só vale para quem está na tabela `lojistas`.
   - **URL Configuration:** em Site URL, o endereço do site. Em Redirect URLs, `https://lioncentroautomotivo.com.br/loja/?conta` e `https://lioncentroautomotivo.com.br/loja/?senha`.
   - **SMTP:** configure um serviço de e-mail próprio. O padrão do Supabase só envia para a equipe do projeto, então os clientes não receberiam a confirmação nem a troca de senha.
   - **Email Templates:** traduza "Confirm signup" e "Reset password" para português.
4. Em **Authentication > Users**, crie o usuário do lojista. Depois rode no **SQL Editor**:

   ```sql
   insert into lojistas select id from auth.users where email = 'EMAIL-DO-LOJISTA';
   ```

5. Cole `supabase/testes.sql` no SQL Editor e rode. Sem erro, as regras de estoque estão certas (ele desfaz tudo no final).
6. Preencha `loja/config.js` com a URL e a chave **publicável** do projeto.

## 2. Frete (Melhor Envio)

1. Crie a conta da Lion e gere o token em **Integrações > Permissões de acesso**, com permissão de cotação, carrinho e rastreio. Anote a validade: quando vencer, o frete para.
2. Em **Supabase > Edge Functions > Secrets**, adicione:
   - `ME_TOKEN`: o token.
   - `LOJA_IE`: a inscrição estadual, para envios com nota fiscal.
   - `ME_URL`: só para testar, com `https://sandbox.melhorenvio.com.br` e um token do sandbox.

## 3. Pagamento (Mercado Pago)

1. Em https://www.mercadopago.com.br/developers/panel, crie uma aplicação do tipo **Checkout Pro** na conta da Lion.
2. Em **Supabase > Edge Functions > Secrets**, adicione:
   - `MP_TOKEN`: o Access Token. Comece com o de teste e troque pelo de produção depois.
   - `SITE_URL`: o endereço do site sem barra no final, por exemplo `https://lioncentroautomotivo.com.br`.

O aviso de pagamento já vai configurado em cada compra.

## 4. Produtos do Mercado Livre

Traz título, descrição, fotos, preço, estoque e condição (novo ou usado) dos anúncios ativos da Lion.

1. Com a conta de vendedor da Lion, entre em https://developers.mercadolivre.com.br e crie um aplicativo:
   - **URI de redirect:** `https://infinity-360.github.io/lion-centro-automotivo/`
   - **Permissões:** só leitura.
2. Na pasta do site, rode:

   ```powershell
   node importar-ml.mjs
   ```

3. Informe o ID e a chave secreta do aplicativo no terminal, abra o link, autorize e cole o endereço da página que abrir. Nada disso fica salvo.
4. Os produtos vão para `loja/produtos.csv`, no lugar das 184 peças copiadas dos anúncios em 19/12/2026.
5. Com o Supabase ativo, importe esse mesmo arquivo em **Importar planilha**, no painel. Complete peso e medidas do que entrar oculto.

As fotos continuam hospedadas no Mercado Livre: se um anúncio for apagado, as fotos dele podem sumir da loja. Nesse caso, envie de novo pelo painel.

## 5. Antes de vender

- Crie uma conta de cliente com um e-mail de fora da equipe, confirme pelo link e teste "Esqueci a senha".
- Faça uma compra real de valor baixo, do carrinho até a etiqueta, e estorne.
- Confirme os dados da empresa no rodapé da loja e em `supabase/functions/_shared/lion.ts` (remetente).
- O site oficial fica no VPS da Hostinger, na pasta `/srv/sites/lion`. Enviar para o GitHub não atualiza o domínio: copie também `index.html`, `img`, `loja` e `painel` para lá.
- No site oficial, o servidor pede usuário e senha para abrir o painel. Para cadastrar um acesso ou trocar uma senha, rode `lion-painel-acesso` no VPS. Com o Supabase ativo, o painel já tem login próprio: retire o bloco `basicauth` de `/etc/caddy/lojas/lion.caddy` se não quiser duas senhas.
