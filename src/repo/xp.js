// XP e patentes (100 XP por nível, igual à v1 — ninguém perde progresso).
const db = require('../core/db');

const XP_POR_NIVEL = 100;
const PATENTES = [
  [1, 'Recruta'], [3, 'Soldado'], [6, 'Cabo'], [10, 'Sargento'], [15, 'Subtenente'],
  [20, 'Tenente'], [30, 'Capitão'], [40, 'Major'], [55, 'Coronel'], [75, 'General'], [100, 'Lenda'],
];

const nivelDe = (xp) => Math.floor(Math.max(0, xp) / XP_POR_NIVEL) + 1;
const patente = (nivel) => PATENTES.filter(p => nivel >= p[0]).pop()[1];
const progresso = (xp) => ({ atual: xp % XP_POR_NIVEL, total: XP_POR_NIVEL });

async function somar(gid, uid, qtd) {
  const r = await db.one(`INSERT INTO membros (guild_id, user_id, xp, nivel) VALUES ($1, $2, $3, $4)
    ON CONFLICT (guild_id, user_id) DO UPDATE SET xp = membros.xp + $3, nivel = (membros.xp + $3) / ${XP_POR_NIVEL} + 1
    RETURNING xp, nivel`, [gid, uid, qtd, nivelDe(qtd)]);
  const antes = nivelDe(r.xp - qtd);
  return { xp: r.xp, nivel: r.nivel, subiu: r.nivel > antes };
}

async function de(gid, uid) {
  const r = await db.one(`SELECT xp, nivel, (SELECT COUNT(*) + 1 FROM membros m2 WHERE m2.guild_id = $1 AND m2.xp > m.xp)::int AS posicao
    FROM membros m WHERE guild_id = $1 AND user_id = $2`, [gid, uid]);
  return r || { xp: 0, nivel: 1, posicao: null };
}

module.exports = { XP_POR_NIVEL, PATENTES, nivelDe, patente, progresso, somar, de };
