// Acesso ao PostgreSQL: pool configurado para muitos servidores, migrações versionadas.
const fs = require('fs');
const path = require('path');
const { env } = require('./env');
const { log } = require('./log');

const L = log('banco');
let driver = null; // { query(sql, params) => { rows, rowCount } }

function conectar() {
  if (driver) return driver;
  const { Pool } = require('pg');
  const pool = new Pool({
    connectionString: env.databaseUrl,
    max: 10,                       // conexões simultâneas
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
    statement_timeout: 15_000,     // nenhuma consulta trava o bot
    application_name: 'kodafive',
  });
  pool.on('error', (e) => L.error('erro no pool', e.message));
  driver = pool;
  return driver;
}

// Para testes: troca o driver (ex.: PGlite)
function usarDriver(d) { driver = d; }

async function query(sql, params = []) {
  const inicio = Date.now();
  const r = await conectar().query(sql, params);
  const ms = Date.now() - inicio;
  if (ms > 500) L.warn(`consulta lenta (${ms} ms): ${sql.replace(/\s+/g, ' ').slice(0, 120)}`);
  return r;
}
const rows = async (sql, p) => (await query(sql, p)).rows;
const one = async (sql, p) => (await query(sql, p)).rows[0] || null;

// Transação simples (pool pg). No driver de teste roda direto.
async function tx(fn) {
  const d = conectar();
  if (!d.connect) return fn({ query: (s, p) => d.query(s, p) });
  const c = await d.connect();
  try {
    await c.query('BEGIN');
    const r = await fn(c);
    await c.query('COMMIT');
    return r;
  } catch (e) {
    await c.query('ROLLBACK').catch(() => {});
    throw e;
  } finally { c.release(); }
}

async function migrar() {
  await query(`CREATE TABLE IF NOT EXISTS schema_migrations (nome TEXT PRIMARY KEY, aplicada_em TIMESTAMP DEFAULT NOW())`);
  const feitas = new Set((await rows('SELECT nome FROM schema_migrations')).map(r => r.nome));
  const dir = path.join(__dirname, '..', 'db', 'migrations');
  const arquivos = fs.readdirSync(dir).filter(f => f.endsWith('.sql')).sort();
  for (const arq of arquivos) {
    if (feitas.has(arq)) continue;
    const sql = fs.readFileSync(path.join(dir, arq), 'utf8');
    L.info(`aplicando migração ${arq}`);
    await tx(async (c) => {
      await c.query(sql);
      await c.query('INSERT INTO schema_migrations (nome) VALUES ($1)', [arq]);
    });
  }
  L.info(`banco pronto (${arquivos.length} migrações)`);
}

// Trava distribuída: garante que um job agendado rode em só uma instância por vez.
async function comTrava(chave, fn) {
  const d = conectar();
  if (!d.connect) return fn();
  const c = await d.connect();
  try {
    const { rows: [r] } = await c.query('SELECT pg_try_advisory_lock(hashtext($1)) AS ok', [chave]);
    if (!r.ok) return null;
    try { return await fn(); } finally { await c.query('SELECT pg_advisory_unlock(hashtext($1))', [chave]); }
  } finally { c.release(); }
}

async function fechar() { if (driver?.end) await driver.end(); }

module.exports = { query, rows, one, tx, migrar, comTrava, usarDriver, fechar };
