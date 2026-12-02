// Índice de Saúde (exclusivo KodaFive): nota de 0 a 100 da facção com diagnóstico e próximos passos.
const db = require('../core/db');
const kit = require('../ui/kit');
const { topoVivo } = require('../ui/topo');
const nav = require('../ui/nav');
const T = require('../ui/theme');
const { criarCache } = require('../core/cache');

const cache = criarCache({ ttl: 10 * 60_000, max: 3000 });

async function calcular(gid, cfg, { semCache = false } = {}) {
  if (semCache) cache.delete(gid);
  return cache.obter(gid, async () => {
    const [atv, metas, rec, pun] = await Promise.all([
      db.one(`SELECT COUNT(DISTINCT user_id) FILTER (WHERE entrada > NOW() - INTERVAL '7 days')::int AS a7,
                     COUNT(DISTINCT user_id)::int AS a30
              FROM bate_ponto WHERE guild_id = $1 AND entrada > NOW() - INTERVAL '30 days'`, [gid]),
      db.rows(`SELECT m.meta_quantidade, COALESCE(SUM(e.quantidade), 0)::int AS total, COUNT(DISTINCT e.user_id)::int AS membros
               FROM meta_farm_config m LEFT JOIN entregas_farm e ON e.meta_id = m.id AND e.status = 'validado' AND e.data_registro >= $2
               WHERE m.guild_id = $1 GROUP BY m.id`, [gid, cfg.farm_ciclo_inicio || new Date(0)]),
      db.one("SELECT COUNT(*)::int AS n FROM recrutamento WHERE guild_id = $1 AND status = 'aprovado' AND data_registro > NOW() - INTERVAL '30 days'", [gid]),
      db.one("SELECT COUNT(*)::int AS n FROM conduta WHERE guild_id = $1 AND data > NOW() - INTERVAL '30 days'", [gid]),
    ]);
    const base = Math.max(1, atv.a30);
    const estrutura = [cfg.canal_rh_id, cfg.cargo_aprovado_id, cfg.canal_ponto_id, cfg.cargo_tribunal_id, cfg.canal_log_tribunal_id, cfg.canal_log_farm_id].filter(Boolean).length / 6;

    let farm = 0;
    if (metas.length) {
      const individual = (cfg.farm_modo || 'individual') === 'individual';
      farm = metas.reduce((s, m) => s + (individual
        ? Math.min(1, m.total / Math.max(1, m.meta_quantidade * Math.max(1, Math.round(atv.a7 * 0.6))))
        : Math.min(1, m.total / Math.max(1, m.meta_quantidade))), 0) / metas.length;
    }
    const partes = [
      { nome: 'Atividade', e: '⏱️', max: 30, pts: atv.a30 ? 30 * Math.min(1, atv.a7 / base) : 0, det: `${atv.a7} membros bateram ponto na semana (de ${atv.a30} no mês)` },
      { nome: 'Produção', e: '📦', max: 25, pts: 25 * farm, det: metas.length ? `${Math.round(farm * 100)}% das metas do ciclo` : 'nenhuma meta de farm criada' },
      { nome: 'Crescimento', e: '🪪', max: 15, pts: 15 * Math.min(1, rec.n / 5), det: `${rec.n} aprovados em 30 dias` },
      { nome: 'Disciplina', e: '⚖️', max: 15, pts: atv.a30 ? 15 * (1 - Math.min(1, (pun.n / base) * 2)) : 7.5, det: `${pun.n} punições em 30 dias` },
      { nome: 'Estrutura', e: '🧱', max: 15, pts: 15 * estrutura, det: `${Math.round(estrutura * 100)}% da configuração essencial` },
    ];
    const nota = Math.round(partes.reduce((s, p) => s + p.pts, 0));
    const resumo = nota >= 80 ? 'facção em excelente forma' : nota >= 55 ? 'operação estável, com pontos a melhorar' : nota >= 30 ? 'atenção: atividade abaixo do ideal' : 'facção parada, precisa de ação';
    const dicas = [];
    if (!metas.length) dicas.push('Crie metas de farm para medir a produção.');
    if (atv.a30 && atv.a7 / base < 0.5) dicas.push('Menos da metade bateu ponto na semana: use o Alerta Geral ou ligue o Expurgo.');
    if (!atv.a30) dicas.push('Publique o Bate-Ponto: sem registros de serviço não dá para medir a atividade.');
    if (rec.n < 2) dicas.push('Publique o painel de alistamento para atrair novos membros.');
    if (estrutura < 1) dicas.push('Termine a implantação na Central (canais e cargos essenciais).');
    if (pun.n / base > 0.3) dicas.push('Muitas punições em relação ao tamanho da facção: revise as regras com a equipe.');
    return { nota, resumo, partes, dicas };
  });
}

async function painel(ctx) {
  const cfg = await ctx.cfg();
  const r = await calcular(ctx.gid, cfg, { semCache: true });
  const selo = require('./qg').saudeSelo(r.nota);
  const pt = (nome) => r.partes.find(p => p.nome === nome);
  const t = await topoVivo(ctx.guild, 'saude', {
    titulo: 'Índice de Saúde', nota: r.nota, sub: `${r.resumo[0].toUpperCase() + r.resumo.slice(1)}. Nota de 0 a 100 recalculada com dados reais.`,
    kpis: ['Atividade', 'Produção', 'Crescimento', 'Disciplina'].map(nome => {
      const p = pt(nome); const f = p ? p.pts / p.max : 0;
      return { rotulo: nome, valor: p ? `${Math.round(p.pts)}/${p.max}` : '—', tom: f >= 0.75 ? 'ok' : f >= 0.4 ? 'alerta' : 'ruim' };
    }),
  });
  return { ...kit.msg(kit.painel('saude', [
    ...t.itens,
    kit.sep(),
    kit.texto(`# ${selo} ${r.nota}/100\n${r.resumo[0].toUpperCase() + r.resumo.slice(1)}.`),
    kit.sep(),
    kit.texto(r.partes.map(p => `${p.e} **${p.nome}** • ${Math.round(p.pts)}/${p.max}\n${kit.barra(p.pts, p.max, 10)}\n-# ${p.det}`).join('\n')),
    r.dicas.length ? kit.sep() : null,
    r.dicas.length ? kit.texto(`### Próximos passos\n${r.dicas.map(d => `› ${d}`).join('\n')}`) : null,
    kit.sep(),
    nav.voltar([kit.botao({ id: 'saude:painel', emoji: 'atualizar', rotulo: 'Recalcular' })]),
  ]), { efemero: true }), ...t.anexo };
}

module.exports = {
  nome: 'saude',
  calcular, painel,
  rotas: { painel: { run: async (ctx) => ctx.atualizar(await painel(ctx)) } },
};
