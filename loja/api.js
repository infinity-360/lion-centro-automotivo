// A cópia no GitHub Pages não tem servidor: lá a loja roda como demonstração, só no navegador.
export const DEMO = location.hostname.endsWith('.github.io')
export const api = (await import(DEMO ? './api-demo.js' : './api-loja.js')).default

export const reais = (v) => Number(v).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
export const precoAtual = (p) => Number(p.preco_promocional ?? p.preco)
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)
export const semAcento = (s) => String(s ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
export const foto = (url, alt = '') => url
  ? `<img src="${esc(url)}" alt="${esc(alt)}" loading="lazy">`
  : '<svg class="sem-foto" viewBox="0 0 24 24" role="img" aria-label="Sem foto"><path d="M4 5h16v14H4zM4 16l5-5 4 4 3-3 4 4M15 9h.01"/></svg>'
