// Boletim semanal (Premium, exclusivo): toda segunda às 10h, o resumo da semana da facção no canal escolhido.
const db = require('../core/db');
const kit = require('../ui/kit');
const { topoVivo } = require('../ui/topo');
const nav = require('../ui/nav');
const T = require('../ui/theme');
const cfgRepo = require('../repo/config');
const dc = require('../core/discord');
const { ts, duracao, hojeBR } = require('../core/time');
const { emLotes } = require('../core/scheduler');

const nomeFaccao = (guild, cfg) => (cfg.nome_faccao && cfg.nome_faccao !== 'Nossa Facção' ? cfg.nome_faccao : guild.name);
const diaMes = (d) => new Date(d).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit' });
const semente = (s) => [...String(s)].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 2147483647, 7);

// Dados do card em imagem: semana atual x semana anterior, destaque e top 3
async function dadosCard(guild, cfg) {
  const gid = guild.id;
  const horasSQL = (de, ate) => db.one(`SELECT COALESCE(SUM(EXTRACT(EPOCH FROM (COALESCE(saida, NOW()) - entrada))), 0)::int AS s, COUNT(DISTINCT user_id)::int AS n
    FROM bate_ponto WHERE guild_id = $1 AND entrada > NOW() - make_interval(days => $2) AND entrada <= NOW() - make_interval(days => $3)`, [gid, de, ate]);
  const farmSQL = (de, ate) => db.one(`SELECT COALESCE(SUM(quantidade), 0)::int AS q FROM entregas_farm
    WHERE guild_id = $1 AND status = 'validado' AND data_registro > NOW() - make_interval(days => $2) AND data_registro <= NOW() - make_interval(days => $3)`, [gid, de, ate]);
  const [h, hAnt, f, fAnt, rec, topH, topF, nota] = await Promise.all([
    horasSQL(7, 0), horasSQL(14, 7), farmSQL(7, 0), farmSQL(14, 7),
    db.one("SELECT COUNT(*)::int AS a FROM recrutamento WHERE guild_id = $1 AND status = 'aprovado' AND data_registro > NOW() - INTERVAL '7 days'", [gid]),
    db.rows("SELECT user_id, SUM(EXTRACT(EPOCH FROM (COALESCE(saida, NOW()) - entrada)))::int AS s FROM bate_ponto WHERE guild_id = $1 AND entrada > NOW() - INTERVAL '7 days' GROUP BY user_id ORDER BY s DESC LIMIT 3", [gid]),
    db.rows("SELECT user_id, SUM(quantidade)::int AS q FROM entregas_farm WHERE guild_id = $1 AND status = 'validado' AND data_registro > NOW() - INTERVAL '7 days' GROUP BY user_id ORDER BY q DESC LIMIT 3", [gid]),
    require('./saude').calcular(gid, cfg, { semCache: true }),
  ]);
  const delta = (a, b) => (b > 0 ? ((a - b) / b) * 100 : null);
  const pessoa = async (uid) => {
    const m = await dc.membro(guild, uid);
    const u = m?.user || await guild.client?.users?.fetch(uid).catch(() => null);
    return { nome: m?.displayName || u?.globalName || u?.username || 'Membro', avatarUrl: u?.displayAvatarURL?.({ extension: 'png', size: 256 }) || null };
  };
  const horasTxt = (s) => `${Math.round(Number(s) / 3600)}h`;
  const dest = topH[0] ? { ...(await pessoa(topH[0].user_id)), texto: `${horasTxt(topH[0].s)} de serviço na semana` } : null;
  const usarFarm = topF.length > 0;
  const itens = await Promise.all((usarFarm ? topF : topH).map(async (t) => ({ ...(await pessoa(t.user_id)), valor: usarFarm ? kit.num(t.q) : horasTxt(t.s) })));
  return {
    nome: nomeFaccao(guild, cfg),
    iconeUrl: guild.iconURL?.({ extension: 'png', size: 256 }) || null,
    periodo: `${diaMes(Date.now() - 7 * 86_400_000)} A ${diaMes(Date.now())}`,
    nota: nota.nota, resumo: nota.resumo,
    horas: { texto: horasTxt(h.s), delta: delta(Number(h.s), Number(hAnt.s)) },
    farm: { texto: kit.num(f.q), delta: delta(Number(f.q), Number(fAnt.q)) },
    ativos: h.n, novos: rec.a,
    destaque: dest,
    top: { titulo: usarFarm ? 'TOP FARM DA SEMANA' : 'TOP HORAS DA SEMANA', itens },
    semente: semente(gid),
  };
}

// Feed (1080x1350) e story (1080x1920). Retorna null se algo falhar: o boletim em texto continua saindo.
async function cards(guild, cfg) {
  try { return await require('../ui/cartao').gerar(await dadosCard(guild, cfg)); } catch (e) {
    require('../core/log').log('boletim').warn('card em imagem falhou', e?.message || e);
    return null;
  }
}

// Mensagem completa do boletim: card em imagem no topo + resumo em texto
async function completo(guild, cfg) {
  const c = await cards(guild, cfg);
  const p = await montar(guild, cfg, { card: !!c });
  if (c) p.files = [{ attachment: c.feed, name: 'boletim.png' }];
  return p;
}

async function montar(guild, cfg, { card = false } = {}) {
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
    kit.galeria(card ? 'attachment://boletim.png' : T.banner('boletim')),
    kit.texto(`# ${T.e('boletim')} Boletim semanal\n**${nomeFaccao(guild, cfg)}** • ${ts(inicio, 'd')} a ${ts(new Date(), 'd')}`),
    kit.sep(),
    kit.texto(`### ${require('./qg').saudeSelo(nota.nota)} Índice de Saúde: ${nota.nota}/100\n-# ${nota.resumo}`),
    kit.sep(),
    kit.texto([
      `⏱️ **${duracao(Number(horas.s) * 1000)}** de serviço • ${horas.n} membros ativos`,
      topP.length ? `-# ${topP.map((t, i) => `${kit.medalha(i)} <@${t.user_id}> ${duracao(t.s * 1000)}`).join('  ')}` : null,
      `📦 **${kit.num(farm.q)}** itens entregues em ${farm.n} entregas`,
      topF.length ? `-# ${topF.map((t, i) => `${kit.medalha(i)} <@${t.user_id}> ${kit.num(t.q)}`).join('  ')}` : null,
      `🪪 **${rec.a}** novos membros aprovados (${rec.t} fichas)`,
      `⚖️ **${np('multa')}** multas • **${np('advertencia')}** advertências • **${np('suspensao')}** suspensões${np('expulsao') ? ` • **${np('expulsao')}** expulsões` : ''}`,
    ].filter(Boolean).join('\n')),
    destaque ? kit.sep() : null,
    destaque ? kit.texto(`### ⭐ Destaque da semana\n<@${destaque}> — mais horas de serviço. Parabéns!`) : null,
    novos.length ? kit.texto(`-# Patentes mais altas: ${novos.map(n => `<@${n.user_id}> (nv ${n.nivel})`).join(' • ')}`) : null,
    kit.rodape('boletim automático toda segunda às 10h'),
  ]), { mencoes: { parse: [] } });
}

async function painel(ctx) {
  const cfg = await ctx.cfg();
  const ultimo = cfg.boletim_ultimo ? String(cfg.boletim_ultimo).slice(0, 10).split('-').reverse().join('/') : '—';
  const t = await topoVivo(ctx.guild, 'boletim', {
    titulo: 'Boletim Semanal', sub: 'Toda segunda às 10h (Brasília): horas, farm, recrutamento, disciplina e o destaque da semana.',
    kpis: [
      { rotulo: 'Situação', valor: cfg.boletim_ativo ? 'Ligado' : 'Desligado', tom: cfg.boletim_ativo ? 'ok' : null },
      { rotulo: 'Próximo envio', valor: cfg.boletim_ativo ? 'Segunda 10h' : '—' },
      { rotulo: 'Último envio', valor: ultimo },
    ],
    ajustes: [
      { rotulo: 'Canal do boletim', ok: !!cfg.boletim_canal_id },
      { rotulo: 'Ligar o boletim', ok: !!cfg.boletim_ativo },
    ],
  });
  return { ...kit.msg(kit.painel('boletim', [
    ...t.itens,
    kit.sep(),
    kit.texto(`${kit.status(cfg.boletim_ativo, 'Ligado', 'Desligado')}\n${kit.campo('Canal do boletim', kit.canal(cfg.boletim_canal_id))}${cfg.boletim_ultimo ? `\n-# Último envio: ${String(cfg.boletim_ultimo).slice(0, 10)}` : ''}`),
    kit.sep(),
    nav.seletorCanal('boletim_canal_id', 'boletim', 'Canal onde o boletim é publicado', cfg.boletim_canal_id),
    nav.voltar([
      kit.botao({ id: 'boletim:alternar', rotulo: cfg.boletim_ativo ? 'Desligar' : 'Ligar', estilo: cfg.boletim_ativo ? 'perigo' : 'sucesso', desativado: !cfg.boletim_canal_id }),
      kit.botao({ id: 'boletim:previa', rotulo: 'Ver prévia', emoji: { name: '👁️' } }),
      kit.botao({ id: 'boletim:agora', rotulo: 'Publicar agora', estilo: 'primario', emoji: 'publicar', desativado: !cfg.boletim_canal_id }),
    ]),
    kit.linha(kit.botao({ id: 'boletim:cards', rotulo: 'Baixar cards (feed e story)', estilo: 'sucesso', emoji: { name: '🖼️' } })),
    kit.texto('-# Os cards em imagem saem com a cor do ícone do servidor, prontos para Instagram, TikTok e status.'),
  ]), { efemero: true }), ...t.anexo };
}

// Feed + story para baixar e postar nas redes
async function telaCards(guild, cfg) {
  const c = await require('../ui/cartao').gerar(await dadosCard(guild, cfg));
  return {
    ...kit.msg(kit.painel('boletim', [
      kit.texto(`## 🖼️ Cards da semana\n**Feed** (1080×1350) para Instagram e **story** (1080×1920) para story, TikTok e status.\n-# Toque na imagem › Salvar. Postar o card puxa gente nova para a facção.`),
      kit.galeria('attachment://boletim-feed.png', 'attachment://boletim-story.png'),
    ], { cor: parseInt(c.cor.slice(1), 16) }), { efemero: true }),
    files: [{ attachment: c.feed, name: 'boletim-feed.png' }, { attachment: c.story, name: 'boletim-story.png' }],
  };
}

module.exports = {
  nome: 'boletim',
  painel, montar, completo, dadosCard, telaCards,
  rotas: {
    alternar: { vip: true, run: async (ctx) => { const c = await ctx.cfg(); await cfgRepo.salvar(ctx.gid, { boletim_ativo: !c.boletim_ativo }); return ctx.atualizar(await painel(ctx)); } },
    previa: {
      vip: true,
      run: async (ctx) => {
        await ctx.adiar('reply'); // gerar a imagem pode passar de 3 s
        return ctx.responder({ ...(await completo(ctx.guild, await ctx.cfg())), flags: kit.FLAG_V2 | kit.FLAG_EFEMERO });
      },
    },
    cards: {
      vip: true,
      run: async (ctx) => {
        await ctx.adiar('reply');
        return ctx.responder(await telaCards(ctx.guild, await ctx.cfg()));
      },
    },
    agora: {
      vip: true,
      unico: () => 'agora',
      run: async (ctx) => {
        await ctx.adiar('reply');
        const cfg = await ctx.cfg();
        const falta = ctx.faltaNoCanal(cfg.boletim_canal_id); if (falta) return ctx.erro(falta, { titulo: 'O bot não consegue publicar aí' });
        const m = await dc.enviar(ctx.client, cfg.boletim_canal_id, await completo(ctx.guild, cfg));
        if (!m) return ctx.erro('Não consegui publicar no canal do boletim. Confira as permissões do bot.');
        ctx.feito(`Boletim publicado em <#${cfg.boletim_canal_id}>.`);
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
        await dc.enviar(client, cfg.boletim_canal_id, await completo(g, cfg));
        await cfgRepo.salvar(l.guild_id, { boletim_ultimo: hoje });
      }, { lote: 1, pausa: 800 }); // um card por vez: memória sob controle
    },
  }],
};
