// Métricas do painel do dev: uso de cada módulo (contado em memória e gravado a cada minuto)
// e histórico de entrada/saída do bot nos servidores.
const db = require('./db');
const { hojeBR } = require('./time');
const { log } = require('./log');

const L = log('uso');
let pendentes = new Map(); // 'dia|modulo|guild' -> usos
let timer = null;

function contar(gid, modulo) {
  if (!gid || !modulo) return;
  const k = `${hojeBR()}|${modulo}|${gid}`;
  pendentes.set(k, (pendentes.get(k) || 0) + 1);
}

async function descarregar() {
  if (!pendentes.size) return 0;
  const lote = pendentes;
  pendentes = new Map();
  let n = 0;
  for (const [k, usos] of lote) {
    const [dia, modulo, gid] = k.split('|');
    try {
      await db.query(`INSERT INTO uso_modulos (dia, modulo, guild_id, usos) VALUES ($1,$2,$3,$4)
        ON CONFLICT (dia, modulo, guild_id) DO UPDATE SET usos = uso_modulos.usos + EXCLUDED.usos`, [dia, modulo, gid, usos]);
      n++;
    } catch (e) {
      L.warn('não gravou uso', e.message);
      pendentes.set(k, (pendentes.get(k) || 0) + usos); // tenta de novo no próximo minuto
    }
  }
  return n;
}

function iniciar() {
  if (timer) return;
  timer = setInterval(() => descarregar().catch(() => {}), 60_000);
  timer.unref?.();
}

async function servidorEntrou(g) {
  await db.query(`INSERT INTO servidores_hist (guild_id, nome, membros, entrou_em, saiu_em) VALUES ($1,$2,$3,NOW(),NULL)
    ON CONFLICT (guild_id) DO UPDATE SET nome = $2, membros = $3, entrou_em = NOW(), saiu_em = NULL`, [g.id, g.name || null, g.memberCount || 0]);
}

async function servidorSaiu(g) {
  await db.query(`INSERT INTO servidores_hist (guild_id, nome, membros, saiu_em) VALUES ($1,$2,$3,NOW())
    ON CONFLICT (guild_id) DO UPDATE SET saiu_em = NOW(), nome = COALESCE($2, servidores_hist.nome), membros = COALESCE($3, servidores_hist.membros)`,
  [g.id, g.name || null, g.memberCount || null]);
}

// Na inicialização: registra os servidores que ainda não estão no histórico (data real de entrada do bot)
// e atualiza nome e membros dos que já estão. Não marca saídas aqui (só o evento de saída faz isso).
async function sincronizarServidores(client) {
  for (const g of client.guilds.cache.values()) {
    await db.query(`INSERT INTO servidores_hist (guild_id, nome, membros, entrou_em) VALUES ($1,$2,$3,$4)
      ON CONFLICT (guild_id) DO UPDATE SET nome = $2, membros = $3, saiu_em = NULL`,
    [g.id, g.name || null, g.memberCount || 0, g.joinedAt || new Date()]).catch(e => L.warn('histórico de servidor', e.message));
  }
}

module.exports = { contar, descarregar, iniciar, servidorEntrou, servidorSaiu, sincronizarServidores };
