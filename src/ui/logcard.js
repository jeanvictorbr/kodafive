// Cartão padrão dos canais de log (ponto, plantão, tribunal, expurgo, farm): mesma cara em todos.
// Foto de quem fez à direita, título do evento, detalhes em linhas curtas e a hora no pé.
const kit = require('./kit');
const T = require('./theme');
const { ts } = require('../core/time');

const AVATAR_PADRAO = () => T.asset('logo/kodafive-icone.png');

// avatar de alguém a partir do cache do bot (sem chamar a API); cai no ícone do KodaFive
function avatarDe(client, uid) {
  return client?.users?.cache?.get?.(uid)?.displayAvatarURL?.({ size: 128 }) || AVATAR_PADRAO();
}

// opts: modulo, emoji, titulo, quem (id, para menção), avatar (url), linhas [], lista (texto longo), cor, quando, botoes []
function cartaoLog({ modulo, emoji, titulo, quem, avatar, linhas = [], lista, cor, quando = new Date(), botoes }) {
  const topo = [`### ${emoji || T.e(modulo)} ${titulo}`];
  if (quem) topo.push(`<@${quem}>`);
  const cabeca = avatar ? kit.secao(topo, kit.thumb(avatar)) : kit.texto(topo.join('\n'));
  const detalhes = linhas.filter(Boolean);
  return kit.msg(kit.painel(modulo, [
    cabeca,
    detalhes.length ? kit.texto(detalhes.join('\n')) : null,
    lista ? kit.texto(lista) : null,
    botoes?.length ? kit.linha(...botoes) : null,
    kit.texto(`-# ${ts(quando, 'f')} • ${T.MARCA.nome}`),
  ], { cor }));
}

module.exports = { cartaoLog, avatarDe };
