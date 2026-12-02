// Boletim semanal (Premium, exclusivo): toda segunda às 10h, o resumo da semana da facção no canal escolhido.
const db = require('../core/db');
const kit = require('../ui/kit');
const nav = require('../ui/nav');
const T = require('../ui/theme');
const cfgRepo = require('../repo/config');
const dc = require('../core/discord');
const { ts, duracao, hojeBR } = require('../core/time');
const { emLotes } = require('../core/scheduler');

async function montar(guild, cfg) {
  const gid = guild.id;
  const saude = require('./saude');
  const [horas, topP, farm, topF, rec, pun, novos, nota] = await Promise.all([
    db.one("SELECT COALESCE(SUM(EXTRACT(EPOCH FROM (COALESCE(saida, NOW()) - entrada))), 0)::int AS s, COUNT(DISTINCT user_id)::int AS n FROM bate_ponto WHERE guild_id = $1 AND entrada > NOW() - INTERVAL '7 days'", [gid]),
    db.rows("SELECT user_id, SUM(EXTRACT(EPOCH FROM (COALESCE(saida, NOW()) - entrada)))::int AS s FROM bate_ponto WHERE guild_id = $1 AND entrada > NOW() - INTERVAL '7 days' GROUP BY user_id ORDER BY s DESC LIMIT 3", [gid]),
    db.one("SELECT COALESCE(SUM(quantidade), 0)::int AS q, COUNT(*)::int AS n FROM entregas_farm WHERE guild_id = $1 AND status = 'validado' AND data_registro > NOW() - INTERVAL '7 days'", [gid]),
    db.rows("SELECT user_id, SUM(quantidade)::int AS q FROM entregas_farm WHERE guild_id = $1 AND status = 'validado' AND data_registro > NOW() - INTERVAL '7 days' GROUP BY user_id ORDER BY q DESC LIMIT 3", [gid]),
    db.one("SELECT COUNT(*) FILTER (WHERE status = 'aprovado')::int AS a, COUNT(*)::int AS t FROM recrutamento WHERE guild_id = $1 AND data_registro > NOW() - INTERVAL '7 days'", [gid]),
    db.rows("SELECT tipo, COUNT(*)::int AS n FROM conduta WHERE guild_id = $1 AND data > NOW() - INTERVAL '7 days' GROUP BY tipo", [gid]),
    db.rows("SELECT user_id, xp, nivel FROM membros WHERE guild_id = $1 ORDER BY xp DESC LIMIT 3", [gid]),
    saude.calcular(gid, cfg, { semCache: true }),
  ]);
  const np = (t) => pun.find(p => p.tipo === t)?.n || 0;
  const destaque = topP[0]?.user_id;
  const inicio = new Date(Date.now() - 7 * 86_400_000);
  return kit.msg(kit.painel('boletim', [
    kit.galeria(T.banner('boletim')),
    kit.texto(`# ${T.e('boletim')} Boletim semanal\n**${cfg.nome_faccao && cfg.nome_faccao !== 'Nossa Facção' ? cfg.nome_faccao : guild.name}** • ${ts(inicio, 'd')} a ${ts(new Date(), 'd')}`),
    kit.sep(),
    kit.texto(`### ${require('./qg').saudeSelo(nota.nota)} Índice de Saúde: ${nota.nota}/100\n-# ${nota.resumo}`),
    kit.sep(),
    kit.texto([
      `⏱️ **${duracao(Number(horas.s) * 1000)}** de serviço • ${horas.n} membros ativos`,
      topP.length ? `-# ${topP.map((t, i) => `${kit.medalha(i)} <@${t.user_id}> ${duracao(t.s * 1000)}`).join('  ')}` : null,
      `📦 **${kit.num(farm.q)}** itens entregues em ${farm.n} entregas`,
      topF.length ? `-# ${topF.map((t, i) => `${kit.medalha(i)} <@${t.user_id}> ${kit.num(t.q)}`).join('  ')}` : null,
      `🪪 **${rec.a}** novos membros aprovados (${rec.t} fichas)`,
      `⚖️ **${np('multa')}** multas • **${np('advertencia')}** advertências • **${np('suspensao')}** suspensões`,
    ].filter(Boolean).join('\n')),
    destaque ? kit.sep() : null,
    destaque ? kit.texto(`### ⭐ Destaque da semana\n<@${destaque}> — mais horas de serviço. Parabéns!`) : null,
    novos.length ? kit.texto(`-# Patentes mais altas: ${novos.map(n => `<@${n.user_id}> (nv ${n.nivel})`).join(' • ')}`) : null,
    kit.rodape('boletim automático toda segunda às 10h'),
  ]), { mencoes: { parse: [] } });
}

async function painel(ctx) {
  const cfg = await ctx.cfg();
  return kit.msg(kit.painel('boletim', [
    ...kit.cabecalho('boletim', 'Boletim Semanal', 'Toda segunda às 10h (Brasília) o KodaFive publica o resumo da semana: horas, farm, recrutamento, disciplina e o destaque.'),
    kit.sep(),
    kit.texto(`${kit.status(cfg.boletim_ativo, 'Ligado', 'Desligado')}\n${kit.campo('Canal do boletim', kit.canal(cfg.boletim_canal_id))}${cfg.boletim_ultimo ? `\n-# Último envio: ${String(cfg.boletim_ultimo).slice(0, 10)}` : ''}`),
    kit.sep(),
    nav.seletorCanal('boletim_canal_id', 'boletim', 'Canal onde o boletim é publicado', cfg.boletim_canal_id),
    nav.voltar([
      kit.botao({ id: 'boletim:alternar', rotulo: cfg.boletim_ativo ? 'Desligar' : 'Ligar', estilo: cfg.boletim_ativo ? 'perigo' : 'sucesso', desativado: !cfg.boletim_canal_id }),
      kit.botao({ id: 'boletim:previa', rotulo: 'Ver prévia', emoji: { name: '👁️' } }),
      kit.botao({ id: 'boletim:agora', rotulo: 'Publicar agora', estilo: 'primario', emoji: 'publicar', desativado: !cfg.boletim_canal_id }),
    ]),
  ]), { efemero: true });
}

module.exports = {
  nome: 'boletim',
  painel, montar,
  rotas: {
    alternar: { vip: true, run: async (ctx) => { const c = await ctx.cfg(); await cfgRepo.salvar(ctx.gid, { boletim_ativo: !c.boletim_ativo }); return ctx.atualizar(await painel(ctx)); } },
    previa: { vip: true, run: async (ctx) => ctx.responder({ ...(await montar(ctx.guild, await ctx.cfg())), flags: kit.FLAG_V2 | kit.FLAG_EFEMERO }) },
    agora: {
      vip: true,
      run: async (ctx) => {
        const cfg = await ctx.cfg();
        const m = await dc.enviar(ctx.client, cfg.boletim_canal_id, await montar(ctx.guild, cfg));
        if (!m) return ctx.erro('Não consegui publicar no canal do boletim. Confira as permissões do bot.');
        return ctx.ok(`Boletim publicado em <#${cfg.boletim_canal_id}>.`);
      },
    },
  },
  agendas: [{
    nome: 'segunda', quando: (p) => p.semana === 1 && p.hora === 10 && p.minuto === 0,
    run: async (client) => {
      const hoje = hojeBR();
      const lista = await db.rows("SELECT guild_id FROM server_config WHERE boletim_ativo = true AND boletim_canal_id IS NOT NULL AND (boletim_ultimo IS NULL OR boletim_ultimo < $1::date)", [hoje]);
      await emLotes(lista, async (l) => {
        const g = client.guilds.cache.get(l.guild_id);
        const cfg = await cfgRepo.obter(l.guild_id);
        if (!g || !(await cfgRepo.premium(cfg))) return;
        await dc.enviar(client, cfg.boletim_canal_id, await montar(g, cfg));
        await cfgRepo.salvar(l.guild_id, { boletim_ultimo: hoje });
      }, { lote: 3, pausa: 1500 });
    },
  }],
};
