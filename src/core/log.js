// Logger leve com níveis + envio em lote para o webhook interno (nunca trava o bot).
const { env } = require('./env');

const NIVEIS = { debug: 10, info: 20, warn: 30, error: 40 };
const minimo = NIVEIS[env.logLevel] ?? 20;

function escrever(nivel, escopo, msg, extra) {
  if (NIVEIS[nivel] < minimo) return;
  const hora = new Date().toISOString().slice(11, 19);
  const linha = `[${hora}] ${nivel.toUpperCase().padEnd(5)} ${escopo.padEnd(10)} ${msg}`;
  (nivel === 'error' ? console.error : nivel === 'warn' ? console.warn : console.log)(linha, extra ?? '');
}

const log = (escopo) => ({
  debug: (m, e) => escrever('debug', escopo, m, e),
  info: (m, e) => escrever('info', escopo, m, e),
  warn: (m, e) => escrever('warn', escopo, m, e),
  error: (m, e) => escrever('error', escopo, m, e),
});

// --- Webhook: fila com envio a cada 3 s (respeita rate limit do Discord) ---
const fila = [];
let timer = null;

function webhook(embed) {
  if (!env.webhookLogs) return;
  fila.push({ timestamp: new Date().toISOString(), ...embed });
  if (fila.length > 50) fila.splice(0, fila.length - 50);
  if (!timer) timer = setTimeout(despachar, 3000);
}

// Cada aviso vira um cartão (mesmo visual do bot): foto/ícone à direita, título, detalhes e hora no pé.
// O Discord limita a 40 componentes por mensagem, então vão poucos cartões por envio.
const POR_ENVIO = 6;
function cartaoWebhook(e) {
  const corpo = [`### ${e.title || 'Aviso'}`, e.description].filter(Boolean).join('\n').slice(0, 3800);
  const pe = [e.footer?.text, new Date(e.timestamp || Date.now()).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', dateStyle: 'short', timeStyle: 'short' }), 'KodaFive']
    .filter(Boolean).join(' • ');
  const topo = e.thumbnail?.url
    ? { type: 9, components: [{ type: 10, content: corpo }], accessory: { type: 11, media: { url: e.thumbnail.url } } }
    : { type: 10, content: corpo };
  return { type: 17, accent_color: e.color ?? 0x7C3AED, components: [topo, { type: 10, content: `-# ${pe}` }] };
}

async function enviarWebhook(corpo, query = '') {
  const r = await fetch(`${env.webhookLogs}${query}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo), signal: AbortSignal.timeout(8000),
  });
  return r.ok;
}

async function despachar() {
  timer = null;
  const lote = fila.splice(0, POR_ENVIO);
  if (!lote.length) return;
  try {
    const url = env.webhookLogs.includes('?') ? '&with_components=true' : '?with_components=true';
    const ok = await enviarWebhook({ username: 'KodaFive • Logs', flags: 1 << 15, components: lote.map(cartaoWebhook) }, url);
    // se este webhook não aceitar cartões, cai no formato antigo (embeds) para nenhum aviso se perder
    if (!ok) await enviarWebhook({ username: 'KodaFive • Logs', embeds: lote });
  } catch { /* sem rede: ignora */ }
  if (fila.length) timer = setTimeout(despachar, 3000);
}

module.exports = { log, webhook, cartaoWebhook };
