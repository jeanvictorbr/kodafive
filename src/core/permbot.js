// O que o próprio bot pode fazer num servidor/canal. Calculado com os dados que o bot já tem em memória
// (permissões + cargos + regras do canal), sem chamar a API; se não houver dados, assume que pode (nunca bloqueia à toa).
const { PermissionFlagsBits: P } = require('discord.js');

const NOME = new Map([
  [P.ViewChannel, 'Ver canal'], [P.SendMessages, 'Enviar mensagens'], [P.SendMessagesInThreads, 'Enviar mensagens em tópicos'],
  [P.EmbedLinks, 'Incorporar links'], [P.AttachFiles, 'Anexar arquivos'], [P.ReadMessageHistory, 'Ver histórico de mensagens'],
  [P.ManageRoles, 'Gerenciar cargos'], [P.ManageNicknames, 'Gerenciar apelidos'], [P.ChangeNickname, 'Alterar apelido'],
  [P.KickMembers, 'Expulsar membros'], [P.BanMembers, 'Banir membros'], [P.MentionEveryone, 'Mencionar @everyone'],
  [P.ManageChannels, 'Gerenciar canais'], [P.CreateInstantInvite, 'Criar convite'], [P.ManageGuild, 'Gerenciar servidor'],
]);
const nomes = (lista) => lista.map(b => NOME.get(b) || String(b));

// permissões do bot num canal (ou null se não der para saber)
function noCanal(guild, canalId) {
  const me = guild?.members?.me;
  const canal = guild?.channels?.cache?.get?.(canalId);
  if (!me || !canal?.permissionsFor) return null;
  return { perms: canal.permissionsFor(me), canal };
}

// O que falta para o bot publicar nesse canal: lista de nomes (vazia = tudo certo; null = não sei)
function faltaNoCanal(guild, canalId, { anexos = false } = {}) {
  const r = noCanal(guild, canalId);
  if (!r?.perms) return null;
  const precisa = [P.ViewChannel, r.canal.isThread?.() ? P.SendMessagesInThreads : P.SendMessages];
  if (anexos) precisa.push(P.AttachFiles);
  return nomes(precisa.filter(b => !r.perms.has(b)));
}

// permissões gerais do servidor que os módulos usam; devolve { ok:[], falta:[] } com nomes
function noServidor(guild, precisa) {
  const p = guild?.members?.me?.permissions;
  if (!p?.has) return null;
  return { ok: nomes(precisa.filter(b => p.has(b))), falta: nomes(precisa.filter(b => !p.has(b))) };
}

// Permissões pedidas no convite: só o que os módulos usam (nunca Administrador; listas de bots reprovam)
const CONVITE = [
  P.ViewChannel, P.SendMessages, P.SendMessagesInThreads, P.CreatePublicThreads, P.CreatePrivateThreads,
  P.EmbedLinks, P.AttachFiles, P.ReadMessageHistory, P.AddReactions, P.UseExternalEmojis, P.MentionEveryone,
  P.ManageRoles, P.ManageNicknames, P.ChangeNickname, P.KickMembers, P.BanMembers,
].reduce((soma, b) => soma | b, 0n);

const linkConvite = (appId) => `https://discord.com/oauth2/authorize?client_id=${appId}&permissions=${CONVITE}&integration_type=0&scope=bot+applications.commands`;

module.exports = { faltaNoCanal, noServidor, noCanal, nomes, linkConvite, CONVITE, P };
