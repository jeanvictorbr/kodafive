// Confere mensagens e formulários contra os limites do Discord (usado pelos testes).
function validarPayload(p, onde) {
  const prob = [];
  if (!p || typeof p !== 'object') return [`${onde}: payload vazio`];
  const v2 = (p.flags ?? 0) & (1 << 15);
  let total = 0, chars = 0;
  const ids = new Set();
  const visitar = (c, pai) => {
    total++;
    if (c.type === 10) { chars += c.content.length; if (!c.content.trim()) prob.push('texto vazio'); }
    if (c.type === 17 && !c.components?.length) prob.push('container vazio');
    if (c.type === 9) {
      if (!c.components?.length || c.components.length > 3) prob.push('seção com 0 ou >3 textos');
      if (!c.accessory) prob.push('seção sem acessório');
      else visitar(c.accessory, c);
    }
    if (c.type === 12 && (!c.items?.length || c.items.length > 10)) prob.push('galeria com 0 ou >10 itens');
    if (c.type === 1) {
      const n = c.components?.length || 0;
      const sel = c.components?.some(x => x.type !== 2);
      if (!n || n > 5 || (sel && n !== 1)) prob.push(`linha de ação inválida (${n})`);
      if (pai && pai.type !== 17 && pai !== 'raiz') prob.push('linha fora de lugar');
    }
    if ([2, 3, 5, 6, 8].includes(c.type)) {
      if (c.custom_id) {
        if (c.custom_id.length > 100) prob.push(`custom_id longo: ${c.custom_id}`);
        if (ids.has(c.custom_id)) prob.push(`custom_id repetido: ${c.custom_id}`);
        ids.add(c.custom_id);
      }
      if (c.type === 2 && !c.label && !c.emoji) prob.push('botão sem texto nem emoji');
      if (c.type === 2 && c.label && c.label.length > 80) prob.push('rótulo de botão longo');
      if (c.type === 3) {
        if (!c.options?.length || c.options.length > 25) prob.push('menu com 0 ou >25 opções');
        if ((c.max_values || 1) > c.options.length) prob.push('max_values > opções');
        const vals = new Set(c.options.map(o => o.value));
        if (vals.size !== c.options.length) prob.push(`opções com valor repetido em ${c.custom_id}`);
        c.options.forEach(o => {
          if (!o.label || o.label.length > 100) prob.push('opção com rótulo inválido');
          if (o.description != null && (!o.description || o.description.length > 100)) prob.push(`descrição de opção inválida em ${c.custom_id}`);
        });
        if (c.options.filter(o => o.default).length > (c.max_values || 1)) prob.push(`opções marcadas demais em ${c.custom_id}`);
      }
      if (c.placeholder && c.placeholder.length > 150) prob.push('placeholder longo');
    }
    for (const f of c.components || []) visitar(f, c);
  };
  for (const c of p.components || []) visitar(c, 'raiz');
  if (v2) {
    if (total > 40) prob.push(`${total} componentes (máx 40)`);
    if (chars > 4000) prob.push(`${chars} caracteres de texto (máx 4000)`);
    if (p.content || p.embeds?.length) prob.push('V2 com content/embeds');
  }
  return prob.map(x => `${onde}: ${x}`);
}

function validarModal(m, onde) {
  const prob = [];
  if (!m.custom_id || m.custom_id.length > 100) prob.push('custom_id do modal');
  if (!m.title || m.title.length > 45) prob.push('título do modal');
  if (!m.components?.length || m.components.length > 5) prob.push(`modal com ${m.components?.length} campos`);
  for (const c of m.components) {
    if (c.type !== 18) prob.push('campo fora de Label');
    if (!c.label || c.label.length > 45) prob.push(`rótulo do campo: ${c.label}`);
    if (c.description && c.description.length > 100) prob.push('descrição longa');
    if (c.component.type === 21 && (c.component.options.length < 2 || c.component.options.length > 10)) prob.push('radio com opções inválidas');
    if ([21, 22].includes(c.component.type)) {
      for (const o of c.component.options) if (!o.label || o.label.length > 100 || (o.description && o.description.length > 100)) prob.push(`opção inválida em ${c.component.custom_id}`);
      if (c.component.type === 21 && c.component.options.filter(o => o.default).length > 1) prob.push('radio com mais de um marcado');
    }
    if (c.component.type === 4 && c.component.value && c.component.max_length && c.component.value.length > c.component.max_length) prob.push(`valor inicial maior que o limite em ${c.component.custom_id}`);
  }
  return prob.map(x => `${onde}: ${x}`);
}

module.exports = { validarPayload, validarModal };
