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

async function despachar() {
  timer = null;
  const lote = fila.splice(0, 10);
  if (!lote.length) return;
  try {
    await fetch(env.webhookLogs, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'KodaFive • Logs', embeds: lote }),
      signal: AbortSignal.timeout(8000),
    });
  } catch { /* sem rede: ignora */ }
  if (fila.length) timer = setTimeout(despachar, 3000);
}

module.exports = { log, webhook };
