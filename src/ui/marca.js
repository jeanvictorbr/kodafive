// Identidade por servidor (Premium): troca a assinatura "KodaFive • Koda Studios" pelo nome que o
// servidor deu ao bot (apelido do bot ali). Roda em tudo que o bot envia ou edita: painéis, vitrines, avisos.
const T = require('./theme');
const cfgRepo = require('../repo/config');

async function nomeDoServidor(guild) {
  const nome = guild?.members?.me?.nickname;
  if (!nome || !guild.id) return null;
  const cfg = await cfgRepo.obter(guild.id).catch(() => null);
  return (await cfgRepo.premium(cfg)) ? nome : null;
}

// Devolve o mesmo payload, com a assinatura trocada nos componentes (nunca derruba o envio).
async function personalizar(guild, payload) {
  try {
    if (!payload?.components?.length) return payload;
    const nome = await nomeDoServidor(guild);
    if (!nome) return payload;
    const json = JSON.stringify(payload.components);
    if (!json.includes(T.MARCA.assinatura)) return payload;
    return { ...payload, components: JSON.parse(json.split(T.MARCA.assinatura).join(nome.replace(/["\\]/g, ''))) };
  } catch { return payload; }
}

module.exports = { personalizar, nomeDoServidor };
