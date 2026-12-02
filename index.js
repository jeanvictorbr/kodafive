// KodaFive v2 — gestão profissional de facções de RP no Discord.
const { Client, GatewayIntentBits: G, Partials, Options, ActivityType, Events } = require('discord.js');
const { env, exigir } = require('./src/core/env');
const { log, webhook } = require('./src/core/log');
const db = require('./src/core/db');
const router = require('./src/core/router');
const scheduler = require('./src/core/scheduler');
const eventos = require('./src/events');

const L = log('kodafive');

async function main() {
  exigir('token', 'databaseUrl');
  await db.migrar();
  router.carregar();

  const client = new Client({
    intents: [G.Guilds, G.GuildMembers, G.GuildMessages, G.MessageContent, G.GuildVoiceStates],
    partials: [Partials.GuildMember],
    // Memória enxuta: o bot guarda só o necessário, mesmo em centenas de servidores
    makeCache: Options.cacheWithLimits({
      ...Options.DefaultMakeCacheSettings,
      MessageManager: 25,
      ReactionManager: 0,
      ReactionUserManager: 0,
      GuildEmojiManager: 0,
      GuildStickerManager: 0,
      GuildScheduledEventManager: 0,
      GuildInviteManager: 0,
      StageInstanceManager: 0,
      PresenceManager: 0,
      ThreadMemberManager: 0,
      AutoModerationRuleManager: 0,
      GuildMemberManager: { maxSize: 400, keepOverLimit: (m) => m.id === m.client.user.id },
    }),
    sweepers: {
      ...Options.DefaultSweeperSettings,
      messages: { interval: 900, lifetime: 1800 },
      users: { interval: 1800, filter: () => (u) => u.id !== u.client.user.id },
    },
    presence: { activities: [{ name: 'a facção em ordem • /kodafive', type: ActivityType.Watching }] },
  });

  eventos.registrar(client);
  client.once(Events.ClientReady, async () => {
    L.info(`online como ${client.user.tag} em ${client.guilds.cache.size} servidores (v${env.version})`);
    scheduler.iniciar(client);
    webhook({ title: 'KodaFive online', description: `v${env.version} • ${client.guilds.cache.size} servidores`, color: 0x10B981 });
  });

  process.on('unhandledRejection', (e) => L.error('promessa sem tratamento', e?.stack || e));
  process.on('uncaughtException', (e) => L.error('exceção sem tratamento', e?.stack || e));
  const sair = async () => { L.info('desligando…'); await client.destroy().catch(() => {}); await db.fechar().catch(() => {}); process.exit(0); };
  process.on('SIGINT', sair); process.on('SIGTERM', sair);

  await client.login(env.token);
}

main().catch((e) => { L.error('falha ao iniciar', e?.stack || e); process.exit(1); });
