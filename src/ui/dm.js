// Cartão padrão das mensagens diretas ao membro: ícone da facção, título claro, texto direto e a origem no pé.
const kit = require('./kit');
const T = require('./theme');

// opts: modulo, emoji, titulo, texto, guild (para o ícone e o nome), faccao (nome), cor, botoes []
function cartaoDM({ modulo, emoji, titulo, texto, guild, faccao, cor, botoes }) {
  const nome = faccao || guild?.name || 'KodaFive';
  const icone = guild?.iconURL?.({ size: 128 }) || T.asset('logo/kodafive-icone.png');
  return kit.msg(kit.painel(modulo, [
    kit.secao([`### ${emoji || T.e(modulo)} ${titulo}`, `**${nome}**`], kit.thumb(icone)),
    kit.sep(),
    kit.texto(texto),
    botoes?.length ? kit.linha(...botoes) : null,
    kit.texto(`-# Mensagem automática de ${nome} • ${T.MARCA.nome}`),
  ], { cor }));
}

module.exports = { cartaoDM };
