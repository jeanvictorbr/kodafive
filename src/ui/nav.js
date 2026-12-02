// Peças de navegação comuns a todos os painéis administrativos.
const kit = require('./kit');

const voltar = (extra = []) => kit.linha(kit.botao({ id: 'qg:home', rotulo: 'Central', emoji: 'voltar' }), ...extra);

const voltarModulo = (m, extra = []) => kit.linha(kit.botao({ id: `qg:abrir:${m}`, rotulo: 'Voltar', emoji: 'voltar' }), ...extra);

// Seletores que gravam direto na configuração (rota genérica qg:cfg)
const seletorCanal = (coluna, modulo, placeholder, atual, tipos) =>
  kit.linha(kit.menuCanal({ id: `qg:cfg:${coluna}:${modulo}`, placeholder, padrao: [atual], ...(tipos ? { tipos } : {}) }));
const seletorCargo = (coluna, modulo, placeholder, atual) =>
  kit.linha(kit.menuCargo({ id: `qg:cfg:${coluna}:${modulo}`, placeholder, padrao: [atual] }));

// Paginação simples
function paginar(itens, pagina, porPagina = 10) {
  const total = Math.max(1, Math.ceil(itens.length / porPagina));
  const p = Math.min(Math.max(0, pagina | 0), total - 1);
  return { itens: itens.slice(p * porPagina, (p + 1) * porPagina), pagina: p, total };
}
const botoesPagina = (base, pagina, total) => (total <= 1 ? null : kit.linha(
  kit.botao({ id: `${base}:${pagina - 1}`, emoji: { name: '◀️' }, desativado: pagina <= 0 }),
  kit.botao({ id: `${base}:_`, rotulo: `${pagina + 1} / ${total}`, desativado: true }),
  kit.botao({ id: `${base}:${pagina + 1}`, emoji: { name: '▶️' }, desativado: pagina >= total - 1 }),
));

module.exports = { voltar, voltarModulo, seletorCanal, seletorCargo, paginar, botoesPagina };
