// Endereço completo da ApiGerenciador (com protocolo).
// Em produção vem do arquivo .env.production (VITE_APIGERENCIADOR).
// Em desenvolvimento (npm run dev) usa o valor padrão abaixo.
export const APIGERENCIADOR = (
  import.meta.env.VITE_APIGERENCIADOR || 'http://127.0.0.1:3333'
).replace(/\/+$/, '');
