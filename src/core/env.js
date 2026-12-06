// Leitura e validação das variáveis de ambiente.
require('dotenv').config({ quiet: true });

const lista = (v) => String(v || '').split(',').map(s => s.trim()).filter(Boolean);

const env = {
  token: process.env.DISCORD_TOKEN || '',
  appId: process.env.APP_ID || '',
  databaseUrl: process.env.DATABASE_URL || '',
  devIds: new Set([...lista(process.env.DEV_IDS), ...lista(process.env.DEV_ID)]),
  webhookLogs: process.env.WEBHOOK_LOGS || '',
  inviteUrl: process.env.INVITE_URL || '',
  comunidadeUrl: process.env.COMMUNITY_INVITE_URL || '',
  testGuildId: process.env.TEST_GUILD_ID || '',
  assetBase: (process.env.ASSET_BASE_URL || 'https://raw.githubusercontent.com/jeanvictorbr/kodafive/main/assets').replace(/\/$/, ''),
  logLevel: process.env.LOG_LEVEL || 'info',
  // Ponte com o site (o bot conecta para fora; ver src/core/ponte.js)
  ponteUrl: process.env.PONTE_URL || '',
  ponteSecret: process.env.PONTE_SECRET || '',
  version: require('../../package.json').version,
};

function exigir(...chaves) {
  const faltando = chaves.filter(k => !env[k]);
  if (faltando.length) {
    throw new Error(`Variáveis de ambiente faltando: ${faltando.join(', ')} (veja .env.example)`);
  }
}

module.exports = { env, exigir };
