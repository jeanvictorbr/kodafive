// Configuração por servidor, com cache em memória (1 consulta por minuto por servidor, no máximo).
const db = require('../core/db');
const { criarCache } = require('../core/cache');

const cache = criarCache({ ttl: 60_000, max: 5000 });
const globais = criarCache({ ttl: 30_000, max: 50 });

// colunas que o bot pode gravar (evita SQL com nome de coluna vindo de fora)
const COLUNAS = new Set([
  'canal_rh_id', 'cargo_aprovado_id', 'nome_faccao', 'cargo_recrutador_id', 'painel_titulo', 'painel_desc', 'painel_banner',
  'painel_rodape', 'canal_ponto_id', 'ciclo_farm', 'canal_log_farm_id', 'canal_vitrine_farm', 'msg_vitrine_farm',
  'canal_vitrine_id', 'msg_vitrine_id', 'canal_log_tribunal_id', 'cargo_tribunal_id', 'cargo_alerta_id', 'faq_ativo',
  'is_vip', 'vip_expira_em', 'vip_origem', 'vip_doado_por', 'vip_doado_em', 'canal_plantao_id', 'plantao_log_id',
  'cargo_plantao_id', 'plantao_banner', 'plantao_desc', 'plantao_msg_id', 'plantao_msg_canal_id', 'cargo_suspenso_id',
  'boletim_canal_id', 'boletim_ativo', 'boletim_ultimo', 'farm_modo', 'farm_reset_dia', 'farm_reset_hora',
  'farm_ciclo_inicio', 'farm_exigir_print', 'rec_perguntas', 'rec_apelido_formato', 'ponto_msg_id', 'ponto_msg_canal_id',
  'ponto_max_horas', 'organograma_canal_id', 'organograma_msg_id', 'organograma_cargos',
]);

async function obter(gid) {
  return cache.obter(gid, async () => {
    let r = await db.one('SELECT * FROM server_config WHERE guild_id = $1', [gid]);
    if (!r) {
      await db.query('INSERT INTO server_config (guild_id) VALUES ($1) ON CONFLICT DO NOTHING', [gid]);
      r = await db.one('SELECT * FROM server_config WHERE guild_id = $1', [gid]);
    }
    return r;
  });
}

async function salvar(gid, patch) {
  const chaves = Object.keys(patch).filter(k => COLUNAS.has(k));
  if (!chaves.length) return obter(gid);
  const sets = chaves.map((k, i) => `${k} = $${i + 2}`).join(', ');
  const vals = chaves.map(k => (patch[k] !== null && typeof patch[k] === 'object' && !(patch[k] instanceof Date) ? JSON.stringify(patch[k]) : patch[k]));
  await db.query('INSERT INTO server_config (guild_id) VALUES ($1) ON CONFLICT DO NOTHING', [gid]);
  await db.query(`UPDATE server_config SET ${sets}, atualizado_em = NOW() WHERE guild_id = $1`, [gid, ...vals]);
  cache.delete(gid);
  return obter(gid);
}

function invalidar(gid) { cache.delete(gid); }

async function global(chave) {
  return globais.obter(chave, async () => (await db.one('SELECT valor FROM global_config WHERE chave = $1', [chave]))?.valor ?? null);
}
async function salvarGlobal(chave, valor) {
  await db.query('INSERT INTO global_config (chave, valor) VALUES ($1, $2) ON CONFLICT (chave) DO UPDATE SET valor = $2', [chave, String(valor)]);
  globais.delete(chave);
}

// Premium ativo? (VIP com validade, ou modo gratuito liberado pelo dev)
async function premium(cfg) {
  if (!cfg) return false;
  if ((await global('modo_gratuito')) === 'true') return true;
  if (!cfg.is_vip) return false;
  return !cfg.vip_expira_em || new Date(cfg.vip_expira_em) > new Date();
}

async function auditar(gid, uid, acao, detalhe = '') {
  db.query('INSERT INTO auditoria (guild_id, user_id, acao, detalhe) VALUES ($1,$2,$3,$4)', [gid, uid, acao, String(detalhe).slice(0, 500)]).catch(() => {});
}

module.exports = { obter, salvar, invalidar, global, salvarGlobal, premium, auditar, COLUNAS };
