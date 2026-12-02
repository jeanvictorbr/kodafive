// Atalhos seguros para a API do Discord (nunca derrubam o bot).
const { log } = require('./log');
const { personalizar } = require('../ui/marca');
const { criarCache } = require('./cache');
const L = log('discord');

async function canal(client, id) {
  if (!id) return null;
  return client.channels.cache.get(id) || client.channels.fetch(id).catch(() => null);
}

async function membro(guild, uid) {
  if (!guild || !uid) return null;
  return guild.members.cache.get(uid) || guild.members.fetch(uid).catch(() => null);
}

async function enviar(client, canalId, payload) {
  const c = await canal(client, canalId);
  if (!c?.isTextBased?.()) return null;
  return c.send(await personalizar(c.guild, payload)).catch(e => { L.debug(`envio falhou em ${canalId}`, e.message); return null; });
}

async function dm(user, payload) {
  return user.send(payload).then(() => true).catch(() => false);
}

// Painel público que se atualiza sozinho: edita a mensagem salva; se não der (apagada, versão antiga), posta outra.
async function publicarOuEditar(client, canalId, msgId, payload) {
  const c = await canal(client, canalId);
  if (!c?.isTextBased?.()) return null;
  payload = await personalizar(c.guild, payload);
  if (msgId) {
    const m = await c.messages.fetch(msgId).catch(() => null);
    if (m) {
      const editada = await m.edit({ content: null, embeds: [], ...(payload.files?.length || !JSON.stringify(payload.components || []).includes('attachment://') ? { attachments: [] } : {}), ...payload }).catch(() => null);
      if (editada) return editada;
      await m.delete().catch(() => {});
    }
  }
  return c.send(payload).catch(e => { L.debug(`publicar falhou em ${canalId}`, e.message); return null; });
}

// Busca todos os membros com limite de tempo (para Alerta, Expurgo, Tags)
async function todosMembros(guild) {
  if (guild.members.cache.size >= guild.memberCount) return guild.members.cache;
  try { return await guild.members.fetch({ time: 60_000 }); } catch { return guild.members.cache; }
}

// Quantos membros tem cada cargo, numa chamada só (endpoint do Discord, dez/2025). Sem rede, devolve null.
const contagens = criarCache({ ttl: 60_000, max: 2000 });
async function contagemCargos(guild) {
  if (!guild?.id) return null;
  return contagens.obter(guild.id, async () => guild.client?.rest?.get(`/guilds/${guild.id}/roles/member-counts`).catch(() => null) ?? null);
}

module.exports = { contagemCargos, canal, membro, enviar, dm, publicarOuEditar, todosMembros };
