// Liga os eventos do Discord aos módulos.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { Events } = require('discord.js');
const router = require('../core/router');
const scheduler = require('../core/scheduler');
const cfgRepo = require('../repo/config');
const theme = require('../ui/theme');
const { env } = require('../core/env');
const { log, webhook } = require('../core/log');
const uso = require('../core/uso');

const L = log('eventos');

// Junta os ouvintes que cada módulo declarou em `eventos`
function ouvintes(nome) {
  return router.modulos.map(m => m.eventos?.[nome]).filter(Boolean);
}

function registrar(client) {
  client.on(Events.InteractionCreate, (i) => { router.tratar(i); });

  for (const nome of ['messageCreate', 'voiceStateUpdate', 'guildMemberAdd', 'guildMemberUpdate', 'guildMemberRemove']) {
    const lista = ouvintes(nome);
    if (!lista.length) continue;
    client.on(nome, (...args) => { for (const fn of lista) Promise.resolve(fn(...args)).catch(e => L.warn(`${nome} falhou`, e?.message || e)); });
  }

  client.on(Events.GuildCreate, (g) => {
    uso.servidorEntrou(g).catch(e => L.warn('histórico de entrada', e.message));
    webhook({ title: 'Entrou em um servidor', color: 0x10B981, description: `**${g.name}**\n\`${g.id}\` • ${g.memberCount} membros`, thumbnail: g.iconURL() ? { url: g.iconURL() } : undefined });
  });
  client.on(Events.GuildDelete, (g) => {
    cfgRepo.invalidar(g.id);
    uso.servidorSaiu(g).catch(e => L.warn('histórico de saída', e.message));
    webhook({ title: 'Saiu de um servidor', color: 0xEF4444, description: `**${g.name || 'desconhecido'}**\n\`${g.id}\`` });
  });

  client.once(Events.ClientReady, async () => {
    for (const m of router.modulos) for (const t of m.agendas || []) scheduler.agendar({ ...t, nome: `${m.nome}.${t.nome}` });
    uso.iniciar();
    uso.sincronizarServidores(client).catch(e => L.warn('histórico de servidores', e?.message || e));
    await publicarComandos(client).catch(e => L.error('falha ao publicar comandos', e?.message || e));
    await sincronizarEmojis(client).catch(e => L.warn('emojis do app não sincronizados', e?.message || e));
  });
}

// Publica os comandos só quando mudam (evita rate limit a cada reinício)
async function publicarComandos(client) {
  const dados = [...router.comandos.values()].map(c => (typeof c.dados.toJSON === 'function' ? c.dados.toJSON() : c.dados));
  const hash = crypto.createHash('sha1').update(JSON.stringify(dados) + (env.testGuildId || '')).digest('hex');
  if ((await cfgRepo.global('comandos_hash')) === hash) return L.info('comandos já estão em dia');
  if (env.testGuildId) await client.application.commands.set(dados, env.testGuildId);
  else await client.application.commands.set(dados);
  await cfgRepo.salvarGlobal('comandos_hash', hash);
  L.info(`${dados.length} comandos publicados${env.testGuildId ? ' (servidor de teste)' : ''}`);
}

// Ícones próprios do KodaFive como emojis do app (funcionam em qualquer servidor, sem precisar de Nitro)
async function sincronizarEmojis(client) {
  const dir = path.join(__dirname, '..', '..', 'assets', 'emoji');
  if (!fs.existsSync(dir)) return;
  const existentes = await client.application.emojis.fetch();
  const porNome = new Map(existentes.map(e => [e.name, e]));
  for (const arq of fs.readdirSync(dir).filter(f => f.endsWith('.png'))) {
    const nome = arq.replace(/\.png$/, '');
    let emoji = porNome.get(`kf_${nome}`);
    if (!emoji) {
      emoji = await client.application.emojis.create({ attachment: path.join(dir, arq), name: `kf_${nome}` }).catch(e => { L.warn(`emoji ${nome}`, e.message); return null; });
    }
    if (emoji) theme.registrarEmoji(nome, emoji.id);
  }
  L.info(`${theme.emojisApp.size} emojis próprios ativos`);
}

module.exports = { registrar, publicarComandos, sincronizarEmojis };
