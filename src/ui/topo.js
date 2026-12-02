// Topo vivo dos painéis: a faixa em imagem (ícone ou nota, título, até 4 números e a configuração em segmentos).
// Nunca quebra: sem imagem (fila cheia, erro, timeout) cai no cabeçalho em texto de sempre.
const crypto = require('crypto');
const kit = require('./kit');
const T = require('./theme');
const paineis = require('./paineis');
const { criarCache } = require('../core/cache');
const { log } = require('../core/log');

const L = log('topo');
// guarda só imagens prontas e iguais (mesmos dados = mesma chave). Limite baixo: cada PNG tem ~150-300 KB.
const prontos = criarCache({ ttl: 90_000, max: 40 });

const hex = (n) => `#${Number(n).toString(16).padStart(6, '0')}`;

// Checklist de ajustes de um módulo: [{ rotulo, ok }] -> { feitos, total, faltam: [rotulo] }
function contar(ajustes = []) {
  const lista = ajustes.filter(Boolean);
  return { feitos: lista.filter(a => a.ok).length, total: lista.length, faltam: lista.filter(a => !a.ok).map(a => a.rotulo) };
}

// d = { titulo, sub, kicker?, nota?, kpis?, ajustes?: [{ rotulo, ok }] }
// Retorna { itens, anexo } para usar assim:
//   const t = await topoVivo(ctx.guild, 'rh', {...});
//   return { ...kit.msg(kit.painel('rh', [...t.itens, ...resto])), ...t.anexo };
async function topoVivo(guild, modulo, d) {
  const aj = d.ajustes ? contar(d.ajustes) : null;
  const falta = aj?.faltam.length ? `Para funcionar, falta: ${aj.faltam.slice(0, 3).join(', ').toLowerCase()}${aj.faltam.length > 3 ? '…' : ''}.` : null;
  const sub = falta || d.sub;
  const subTexto = falta ? `${kit.selo('vermelho')} ${falta}` : d.sub;
  const reserva = { itens: kit.cabecalho(modulo, d.titulo, subTexto), anexo: {} };
  try {
    const dados = {
      modulo, cor: hex(T.MODULOS[modulo]?.cor ?? T.MARCA.cor), nota: d.nota ?? null,
      kicker: d.kicker || guild?.name || 'KodaFive', titulo: d.titulo, sub,
      kpis: (d.kpis || []).slice(0, 4).map(k => ({ rotulo: k.rotulo, valor: String(k.valor ?? '—'), tom: k.tom })),
      ajustes: aj ? { feitos: aj.feitos, total: aj.total } : null, semente: guild?.id || modulo,
    };
    const chave = `${guild?.id || '0'}:${modulo}:${crypto.createHash('sha1').update(JSON.stringify(dados)).digest('base64url').slice(0, 16)}`;
    let png = prontos.get(chave);
    if (!png) {
      png = await paineis.topo(chave, dados);
      if (png) prontos.set(chave, png);
    }
    if (!png) return reserva;
    // o aviso do que falta também vai em texto: dá pra ler mesmo com imagens desligadas
    return {
      itens: [kit.galeria('attachment://topo.jpg'), falta ? kit.texto(`${kit.selo('vermelho')} **${falta}**`) : null],
      anexo: { files: [{ attachment: png, name: 'topo.jpg' }] },
    };
  } catch (e) {
    L.debug('topo caiu no texto', e.message);
    return reserva;
  }
}

module.exports = { topoVivo, contar, esquecer: () => prontos.mapa.clear() };
