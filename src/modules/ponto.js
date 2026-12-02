// Bate-ponto: entrada e saída em um clique, painel público "em serviço agora", fechamento automático.
const db = require('../core/db');
const kit = require('../ui/kit');
const nav = require('../ui/nav');
const T = require('../ui/theme');
const cfgRepo = require('../repo/config');
const dc = require('../core/discord');
const { ts, duracao } = require('../core/time');
const { emLotes } = require('../core/scheduler');

const HORAS_MAX = [4, 6, 8, 10, 12, 16, 24];

async function emServico(gid) {
  return db.rows("SELECT user_id, entrada FROM bate_ponto WHERE guild_id = $1 AND status = 'aberto' ORDER BY entrada ASC LIMIT 50", [gid]);
}

async function ranking(gid, dias = 7, limite = 10) {
  return db.rows(`SELECT user_id, SUM(EXTRACT(EPOCH FROM (COALESCE(saida, NOW()) - entrada)))::int AS seg
    FROM bate_ponto WHERE guild_id = $1 AND entrada > NOW() - make_interval(days => $2)
    GROUP BY user_id ORDER BY seg DESC LIMIT $3`, [gid, dias, limite]);
}

async function painelPublico(gid, cfg) {
  const ativos = await emServico(gid);
  const lista = ativos.length
    ? ativos.slice(0, 25).map(a => `🟢 <@${a.user_id}> • desde ${ts(a.entrada, 't')} (${ts(a.entrada, 'R')})`).join('\n') + (ativos.length > 25 ? `\n-# e mais ${ativos.length - 25}` : '')
    : '-# Ninguém em serviço no momento.';
  return kit.msg(kit.painel('ponto', [
    kit.galeria(T.banner('ponto')),
    kit.texto(`# ${T.e('ponto')} Bate-Ponto\nRegistre o início e o fim do seu serviço. Suas horas entram no ranking e no relatório da liderança.`),
    kit.sep(),
    kit.texto(`### Em serviço agora • ${ativos.length}\n${lista}`),
    kit.sep(),
    kit.linha(
      kit.botao({ id: 'ponto:entrar', rotulo: 'Iniciar serviço', estilo: 'sucesso', emoji: { name: '🟢' } }),
      kit.botao({ id: 'ponto:sair', rotulo: 'Encerrar serviço', estilo: 'perigo', emoji: { name: '🔴' } }),
      kit.botao({ id: 'ponto:status', rotulo: 'Minhas horas', emoji: 'relogio' }),
    ),
    kit.rodape(`${cfg.nome_faccao || ''} • fecha sozinho após ${cfg.ponto_max_horas || 12}h`),
  ]));
}

// Atualiza o painel público no máximo a cada 5 s por servidor
const pendentes = new Map();
function agendarPainel(client, gid) {
  if (pendentes.has(gid)) return;
  pendentes.set(gid, setTimeout(async () => {
    pendentes.delete(gid);
    const cfg = await cfgRepo.obter(gid);
    if (!cfg.ponto_msg_canal_id) return;
    const m = await dc.publicarOuEditar(client, cfg.ponto_msg_canal_id, cfg.ponto_msg_id, await painelPublico(gid, cfg));
    if (m && m.id !== cfg.ponto_msg_id) await cfgRepo.salvar(gid, { ponto_msg_id: m.id });
  }, 5000));
}

async function painel(ctx) {
  const cfg = await ctx.cfg();
  const [ativos, top] = await Promise.all([emServico(ctx.gid), ranking(ctx.gid, 7, 5)]);
  return kit.msg(kit.painel('ponto', [
    ...kit.cabecalho('ponto', 'Bate-Ponto', 'Controle de serviço com painel ao vivo e relatório de horas.'),
    kit.sep(),
    kit.texto([
      kit.campo('Canal de relatórios', kit.canal(cfg.canal_ponto_id)),
      kit.campo('Painel público', cfg.ponto_msg_canal_id ? `<#${cfg.ponto_msg_canal_id}> (atualiza sozinho)` : '`não publicado`'),
      kit.campo('Fechamento automático', `após **${cfg.ponto_max_horas || 12} horas** sem encerrar`),
    ].join('\n')),
    kit.sep(),
    kit.texto(`🟢 **${ativos.length}** em serviço agora` + (top.length ? `\n-# Semana: ${top.map((t, i) => `${kit.medalha(i)} <@${t.user_id}> ${duracao(t.seg * 1000)}`).join('  ')}` : '')),
    kit.sep(),
    nav.seletorCanal('canal_ponto_id', 'ponto', 'Canal de relatórios de ponto', cfg.canal_ponto_id),
    kit.linha(kit.menu({ id: 'ponto:max', placeholder: 'Fechar ponto esquecido após…', opcoes: HORAS_MAX.map(h => ({ rotulo: `${h} horas`, valor: String(h), padrao: h === (cfg.ponto_max_horas || 12) })) })),
    nav.voltar([
      kit.botao({ id: 'ponto:publicar', rotulo: 'Publicar painel', estilo: 'primario', emoji: 'publicar' }),
      kit.botao({ id: 'ponto:ranking:7', rotulo: 'Ranking', emoji: 'ranking' }),
      kit.botao({ id: 'ponto:forcar', rotulo: 'Encerrar de alguém', estilo: 'perigo', emoji: 'erro' }),
    ]),
  ]), { efemero: true });
}

async function logar(client, cfg, texto, cor) {
  if (!cfg.canal_ponto_id) return;
  dc.enviar(client, cfg.canal_ponto_id, kit.msg(kit.painel('ponto', [kit.texto(texto)], { cor })));
}

async function encerrar(gid, uid, { auto = false } = {}) {
  return db.one(`UPDATE bate_ponto SET saida = NOW(), status = 'fechado', fechado_auto = $3
    WHERE id = (SELECT id FROM bate_ponto WHERE guild_id = $1 AND user_id = $2 AND status = 'aberto' ORDER BY entrada DESC LIMIT 1)
    RETURNING *`, [gid, uid, auto]);
}

module.exports = {
  nome: 'ponto',
  painel, painelPublico, ranking, emServico,
  legado: [
    [/^btn_ponto_entrar$/, 'ponto:entrar'],
    [/^btn_ponto_sair$/, 'ponto:sair'],
    [/^btn_ponto_status$/, 'ponto:status'],
  ],
  rotas: {
    entrar: {
      perm: 'publico', modo: 'reply',
      run: async (ctx) => {
        const cfg = await ctx.cfg();
        const aberto = await db.one("SELECT entrada FROM bate_ponto WHERE guild_id = $1 AND user_id = $2 AND status = 'aberto'", [ctx.gid, ctx.uid]);
        if (aberto) return ctx.info(`Seu serviço já está aberto desde ${ts(aberto.entrada, 't')} (${ts(aberto.entrada, 'R')}).`);
        await db.query("INSERT INTO bate_ponto (guild_id, user_id, status) VALUES ($1, $2, 'aberto')", [ctx.gid, ctx.uid]);
        logar(ctx.client, cfg, `🟢 <@${ctx.uid}> **iniciou o serviço** ${ts(new Date(), 't')}`, 0x10B981);
        if (cfg.ponto_msg_canal_id) agendarPainel(ctx.client, ctx.gid);
        return ctx.ok(`Serviço iniciado ${ts(new Date(), 't')}. Bom trabalho!\n-# Lembre de encerrar ao sair. Se esquecer, o ponto fecha sozinho após ${cfg.ponto_max_horas || 12}h.`);
      },
    },
    sair: {
      perm: 'publico', modo: 'reply',
      run: async (ctx) => {
        const cfg = await ctx.cfg();
        const r = await encerrar(ctx.gid, ctx.uid);
        if (!r) return ctx.info('Você não tem serviço aberto agora.');
        const tempo = duracao(new Date(r.saida) - new Date(r.entrada));
        logar(ctx.client, cfg, `🔴 <@${ctx.uid}> **encerrou o serviço** • ${tempo}\n-# ${ts(r.entrada, 't')} → ${ts(r.saida, 't')}`, 0xEF4444);
        if (cfg.ponto_msg_canal_id) agendarPainel(ctx.client, ctx.gid);
        return ctx.ok(`Serviço encerrado. Duração: **${tempo}**.`);
      },
    },
    status: {
      perm: 'publico', modo: 'reply',
      run: async (ctx) => {
        const r = await db.one(`SELECT
          COALESCE(SUM(EXTRACT(EPOCH FROM (COALESCE(saida, NOW()) - entrada))) FILTER (WHERE entrada > NOW() - INTERVAL '7 days'), 0)::int AS s7,
          COALESCE(SUM(EXTRACT(EPOCH FROM (COALESCE(saida, NOW()) - entrada))) FILTER (WHERE entrada > NOW() - INTERVAL '30 days'), 0)::int AS s30,
          COUNT(*)::int AS n, MAX(entrada) AS ultimo,
          MAX(entrada) FILTER (WHERE status = 'aberto') AS aberto
          FROM bate_ponto WHERE guild_id = $1 AND user_id = $2`, [ctx.gid, ctx.uid]);
        return ctx.responder(kit.msg(kit.painel('ponto', [
          kit.secao([`## ${T.e('relogio')} Suas horas`, r.aberto ? `🟢 Em serviço desde ${ts(r.aberto, 't')} (${duracao(Date.now() - new Date(r.aberto))})` : '⚪ Fora de serviço'],
            kit.thumb(ctx.i.user.displayAvatarURL({ size: 128 }))),
          kit.sep(),
          kit.texto(`**Últimos 7 dias:** ${duracao(Number(r.s7) * 1000)}\n**Últimos 30 dias:** ${duracao(Number(r.s30) * 1000)}\n**Registros:** ${r.n}${r.ultimo ? ` • último ${ts(r.ultimo, 'R')}` : ''}`),
        ]), { efemero: true }));
      },
    },
    max: {
      run: async (ctx) => { await cfgRepo.salvar(ctx.gid, { ponto_max_horas: +ctx.valores[0] }); return ctx.atualizar(await painel(ctx)); },
    },
    ranking: {
      run: async (ctx, [dias]) => {
        const d = +dias || 7;
        const top = await ranking(ctx.gid, d, 15);
        return ctx.atualizar(kit.msg(kit.painel('ponto', [
          kit.texto(`## ${T.e('ranking')} Ranking de horas • ${d} dias`),
          kit.sep(),
          kit.texto(top.length ? top.map((t, i) => `${kit.medalha(i)} <@${t.user_id}> — **${duracao(t.seg * 1000)}**`).join('\n') : 'Sem registros neste período.'),
          kit.sep(),
          nav.voltarModulo('ponto', [7, 30].map(x => kit.botao({ id: `ponto:ranking:${x}`, rotulo: `${x} dias`, estilo: x === d ? 'primario' : 'secundario' }))),
        ])));
      },
    },
    publicar: {
      run: (ctx) => ctx.atualizar(kit.msg(kit.painel('ponto', [
        kit.texto(`## ${T.e('publicar')} Publicar Bate-Ponto\nO painel mostra quem está em serviço e se atualiza sozinho.`),
        kit.linha(kit.menuCanal({ id: 'ponto:publicar_ok', placeholder: 'Canal do bate-ponto' })),
        nav.voltarModulo('ponto'),
      ]))),
    },
    publicar_ok: {
      run: async (ctx) => {
        const cfg = await ctx.cfg();
        const m = await dc.enviar(ctx.client, ctx.valores[0], await painelPublico(ctx.gid, cfg));
        if (!m) return ctx.erro('Não consegui publicar nesse canal. Confira as permissões do bot.');
        await cfgRepo.salvar(ctx.gid, { ponto_msg_canal_id: m.channelId, ponto_msg_id: m.id });
        await ctx.atualizar(await painel(ctx));
        return ctx.ok(`Bate-ponto publicado em <#${m.channelId}>.`);
      },
    },
    forcar: {
      run: (ctx) => ctx.atualizar(kit.msg(kit.painel('ponto', [
        kit.texto('## Encerrar serviço de um membro\nUse quando alguém esqueceu o ponto aberto.'),
        kit.linha(kit.menuUsuario({ id: 'ponto:forcar_ok', placeholder: 'Escolha o membro' })),
        nav.voltarModulo('ponto'),
      ]))),
    },
    forcar_ok: {
      run: async (ctx) => {
        const uid = ctx.valores[0];
        const r = await encerrar(ctx.gid, uid);
        const cfg = await ctx.cfg();
        if (r) {
          logar(ctx.client, cfg, `🔴 <@${uid}> teve o serviço **encerrado por** <@${ctx.uid}> • ${duracao(new Date(r.saida) - new Date(r.entrada))}`, 0xEF4444);
          agendarPainel(ctx.client, ctx.gid);
          cfgRepo.auditar(ctx.gid, ctx.uid, 'ponto.forcar', uid);
        }
        await ctx.atualizar(await painel(ctx));
        return r ? ctx.ok(`Serviço de <@${uid}> encerrado.`) : ctx.info(`<@${uid}> não estava em serviço.`);
      },
    },
  },
  agendas: [{
    nome: 'fechar-esquecidos', cada: 5,
    run: async (client) => {
      const fechados = await db.rows(`UPDATE bate_ponto b SET status = 'fechado', fechado_auto = true,
          saida = b.entrada + make_interval(hours => COALESCE(s.ponto_max_horas, 12))
        FROM server_config s
        WHERE b.status = 'aberto' AND s.guild_id = b.guild_id AND b.entrada < NOW() - make_interval(hours => COALESCE(s.ponto_max_horas, 12))
        RETURNING b.guild_id, b.user_id, b.entrada, b.saida`);
      const porGuild = new Map();
      for (const f of fechados) (porGuild.get(f.guild_id) || porGuild.set(f.guild_id, []).get(f.guild_id)).push(f);
      await emLotes([...porGuild.entries()], async ([gid, lista]) => {
        if (!client.guilds.cache.has(gid)) return;
        const cfg = await cfgRepo.obter(gid);
        logar(client, cfg, `⏱️ **Fechamento automático**\n${lista.map(f => `<@${f.user_id}> • ${duracao(new Date(f.saida) - new Date(f.entrada))}`).join('\n')}\n-# Ponto aberto por mais de ${cfg.ponto_max_horas || 12}h.`, 0xF59E0B);
        agendarPainel(client, gid);
      });
    },
  }],
};
