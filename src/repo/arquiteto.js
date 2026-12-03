// Banco do Arquiteto: rascunho por servidor e obras (com o "antes" de tudo para desfazer).
const db = require('../core/db');

const JSON_COLS = new Set(['planta', 'acoes', 'ids', 'criados', 'antes', 'avisos', 'cfg_antes']);
const COLS = new Set([...JSON_COLS, 'status', 'passo', 'erro', 'iniciado_em', 'fim_em']);
const ATIVAS = ['fila', 'rodando', 'pausada', 'desfazendo'];

const rascunho = async (gid) => (await db.one('SELECT dados FROM arquiteto_rascunhos WHERE guild_id = $1', [gid]))?.dados || null;

const salvarRascunho = (gid, uid, dados) => db.query(
  `INSERT INTO arquiteto_rascunhos (guild_id, user_id, dados, atualizado_em) VALUES ($1, $2, $3, NOW())
   ON CONFLICT (guild_id) DO UPDATE SET user_id = $2, dados = $3, atualizado_em = NOW()`, [gid, uid, JSON.stringify(dados)]);

const apagarRascunho = (gid) => db.query('DELETE FROM arquiteto_rascunhos WHERE guild_id = $1', [gid]);

async function criarObra({ gid, uid, modo, planta, acoes }) {
  return db.one(`INSERT INTO arquiteto_obras (guild_id, user_id, modo, planta, acoes) VALUES ($1, $2, $3, $4, $5) RETURNING *`,
    [gid, uid, modo, JSON.stringify(planta), JSON.stringify(acoes)]);
}

const obra = (id) => db.one('SELECT * FROM arquiteto_obras WHERE id = $1', [Number(id) || 0]);
const ultima = (gid) => db.one('SELECT * FROM arquiteto_obras WHERE guild_id = $1 ORDER BY criado_em DESC, id DESC LIMIT 1', [gid]);
const ativaDoServidor = (gid) => db.one(`SELECT * FROM arquiteto_obras WHERE guild_id = $1 AND status = ANY($2) ORDER BY id DESC LIMIT 1`, [gid, ATIVAS]);
const ativas = () => db.rows(`SELECT id FROM arquiteto_obras WHERE status IN ('fila', 'rodando', 'desfazendo') ORDER BY id`);

async function atualizar(id, campos) {
  const chaves = Object.keys(campos).filter(k => COLS.has(k));
  if (!chaves.length) return;
  const sets = chaves.map((k, i) => `${k} = $${i + 2}`).join(', ');
  const vals = chaves.map(k => (JSON_COLS.has(k) ? JSON.stringify(campos[k] ?? null) : campos[k]));
  await db.query(`UPDATE arquiteto_obras SET ${sets} WHERE id = $1`, [id, ...vals]);
}

module.exports = { rascunho, salvarRascunho, apagarRascunho, criarObra, obra, ultima, ativaDoServidor, ativas, atualizar, ATIVAS };
