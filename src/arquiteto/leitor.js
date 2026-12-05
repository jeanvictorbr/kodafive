// Leitor: fotografa o servidor (cargos, categorias, canais, permissões) num objeto simples.
// Só lê o que o bot já tem em memória (sem chamar a API): rápido e seguro para centenas de servidores.

const TIPO = { 0: 'texto', 2: 'voz', 4: 'categoria', 5: 'anuncio', 13: 'palco', 15: 'forum', 16: 'midia' };

function overwritesDe(ch) {
  const lista = ch.permissionOverwrites?.cache;
  if (!lista) return [];
  return [...lista.values()].map(o => ({ id: o.id, tipo: o.type, allow: String(o.allow?.bitfield ?? o.allow ?? 0), deny: String(o.deny?.bitfield ?? o.deny ?? 0) }));
}

// guild (discord.js) -> foto
function ler(guild) {
  const me = guild.members?.me;
  const topoBot = me?.roles?.highest?.position ?? 0;
  const sistema = new Set([guild.rulesChannelId, guild.publicUpdatesChannelId, guild.safetyAlertsChannelId].filter(Boolean));

  const cargos = [...(guild.roles?.cache?.values() ?? [])]
    .filter(r => r.id !== guild.id)
    .map(r => ({
      id: r.id, nome: r.name, cor: r.colors?.primaryColor ?? r.color ?? 0, posicao: r.position ?? 0, separado: !!r.hoist,
      gerenciado: !!r.managed, editavel: !r.managed && (r.position ?? 0) < topoBot,
    }))
    .sort((a, b) => b.posicao - a.posicao);

  const todos = [...(guild.channels?.cache?.values() ?? [])].filter(c => !c.isThread?.() && TIPO[c.type]);
  const canalObj = (c) => ({
    id: c.id, nome: c.name, tipo: TIPO[c.type], pai: c.parentId || null, posicao: c.rawPosition ?? c.position ?? 0,
    topico: c.topic || null, sistema: sistema.has(c.id), sincronizado: c.permissionsLocked ?? null, overwrites: overwritesDe(c),
  });
  const categorias = todos.filter(c => c.type === 4).sort((a, b) => (a.rawPosition ?? 0) - (b.rawPosition ?? 0))
    .map(c => ({ ...canalObj(c), canais: [] }));
  const porId = new Map(categorias.map(c => [c.id, c]));
  const soltos = [];
  for (const c of todos.filter(x => x.type !== 4).sort((a, b) => (a.rawPosition ?? 0) - (b.rawPosition ?? 0))) {
    const o = canalObj(c);
    (porId.get(o.pai)?.canais ?? soltos).push(o);
  }
  return {
    id: guild.id, nome: guild.name, topoBot, sistema: [...sistema],
    comunidade: !!guild.features?.includes?.('COMMUNITY'),
    cargos, categorias, soltos,
    totalCanais: todos.length,
  };
}

// lista achatada de canais (sem categorias)
const canaisDe = (foto) => [...foto.soltos, ...foto.categorias.flatMap(c => c.canais)];

module.exports = { ler, canaisDe, TIPO };
