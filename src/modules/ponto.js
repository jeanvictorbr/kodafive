// Bate-ponto: entrada e saída em um clique, painel público "em serviço agora", fechamento automático.
const db = require('../core/db');
const kit = require('../ui/kit');
const { cartaoLog, avatarDe } = require('../ui/logcard');
const nav = require('../ui/nav');
const T = require('../ui/theme');
const cfgRepo = require('../repo/config');
const dc = require('../core/discord');
const { ts, duracao, hojeBR, partes } = require('../core/time');
const paineis = require('../ui/paineis');
const L = require('../core/log').log('ponto');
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

// ---------------------------------------------------------------- painel ao vivo
const SEMANA = ['DOM', 'SEG', 'TER', 'QUA', 'QUI', 'SEX', 'SÁB'];
const DIA = 86_400_000;
const semente = (s) => [...String(s)].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 2147483647, 7);
const nomeFaccao = (guild, cfg) => (cfg.nome_faccao && cfg.nome_faccao !== 'Nossa Facção' ? cfg.nome_faccao : guild?.name || 'Facção');

// Números do painel: quem está em serviço, horas por dia (fuso de Brasília), semana x semana anterior, líder.
// Os dias são agrupados aqui no Node com o mesmo relógio do resto do bot (não depende do fuso do banco).
async function numeros(gid) {
  const [ativos, sessoes] = await Promise.all([
    emServico(gid),
    db.rows(`SELECT user_id, entrada, saida FROM bate_ponto WHERE guild_id = $1 AND entrada > NOW() - INTERVAL '15 days'
      ORDER BY entrada DESC LIMIT 8000`, [gid]),
  ]);
  const agora = Date.now();
  const dias = Array.from({ length: 14 }, (_, i) => hojeBR(new Date(agora - (13 - i) * DIA)));
  const porDia = new Map(dias.map(d => [d, 0]));
  const porMembro = new Map();
  const ontem = dias[12], corte = agora - DIA;
  let ontemAteAgora = 0;
  for (const r of sessoes) {
    const ini = new Date(r.entrada).getTime(), fim = r.saida ? new Date(r.saida).getTime() : agora;
    if (!Number.isFinite(ini) || fim <= ini) continue;
    const seg = (fim - ini) / 1000, dia = hojeBR(new Date(ini));
    if (porDia.has(dia)) porDia.set(dia, porDia.get(dia) + seg);
    if (dia === ontem && ini < corte) ontemAteAgora += (Math.min(fim, corte) - ini) / 1000;
    if (ini > agora - 7 * DIA) porMembro.set(r.user_id, (porMembro.get(r.user_id) || 0) + seg);
  }
  const serie = dias.map(d => porDia.get(d));
  const semana = serie.slice(7).reduce((a, b) => a + b, 0), anterior = serie.slice(0, 7).reduce((a, b) => a + b, 0);
  const lider = [...porMembro.entries()].sort((a, b) => b[1] - a[1])[0] || null;
  const pct = (a, b) => (b > 60 ? ((a - b) / b) * 100 : null);
  return {
    ativos, lider, semana, deltaSemana: pct(semana, anterior),
    hoje: { seg: serie[13], delta: pct(serie[13], ontemAteAgora) },
    dias: dias.slice(7).map((d, i) => ({
      rotulo: i === 6 ? 'HOJE' : SEMANA[new Date(`${d}T12:00:00Z`).getUTCDay()], seg: serie[7 + i], hoje: i === 6,
    })),
  };
}

const variacao = (d) => (d == null || !Number.isFinite(d) ? '' : ` ${d >= 0 ? '▲' : '▼'} ${Math.abs(Math.round(d))}%`);

async function painelPublico(guild, cfg) {
  const gid = guild?.id || cfg.guild_id;
  const n = await numeros(gid);
  const faccao = nomeFaccao(guild, cfg);
  const agora = new Date();
  const p = partes(agora);

  // imagem ao vivo (até 8 pessoas com foto e tempo) — se falhar, o painel sai em texto
  let png = null;
  if (guild) {
    const pessoas = await Promise.all(n.ativos.slice(0, 8).map(async (a) => {
      const m = await dc.membro(guild, a.user_id);
      return { nome: m?.displayName || m?.user?.username || 'Membro', avatarUrl: m?.user?.displayAvatarURL?.({ extension: 'png', size: 128 }) || null,
        seg: (agora - new Date(a.entrada)) / 1000 };
    }));
    png = await paineis.ponto(`ponto:${gid}`, {
      faccao, semente: semente(gid), atualizado: `${String(p.hora).padStart(2, '0')}:${String(p.minuto).padStart(2, '0')}`,
      hoje: n.hoje, total: n.ativos.length, ativos: pessoas, semana: n.dias,
    });
  }

  const nomes = n.ativos.slice(0, 15).map(a => `<@${a.user_id}>`).join(' ') + (n.ativos.length > 15 ? ` e mais ${n.ativos.length - 15}` : '');
  const resumo = `### ${kit.selo(n.ativos.length ? 'verde' : 'amarelo')} ${n.ativos.length} em serviço  •  ${paineis.horasTxt(n.semana)} na semana${variacao(n.deltaSemana)}` +
    (n.lider ? `\n-# 🥇 Mais horas na semana: <@${n.lider[0]}> (${paineis.horasTxt(n.lider[1])})` : '\n-# Ninguém bateu ponto nesta semana ainda.');
  const listaTexto = n.ativos.length
    ? n.ativos.slice(0, 25).map(a => `${kit.selo('verde')} <@${a.user_id}> • desde ${ts(a.entrada, 't')} (${ts(a.entrada, 'R')})`).join('\n') + (n.ativos.length > 25 ? `\n-# e mais ${n.ativos.length - 25}` : '')
    : '-# Ninguém em serviço no momento.';

  return {
    ...kit.msg(kit.painel('ponto', [
      png ? kit.galeria('attachment://ponto.jpg') : kit.galeria(T.banner('ponto')),
      png ? null : kit.texto(`# ${T.e('ponto')} Bate-Ponto\nRegistre o início e o fim do seu serviço. Suas horas entram no ranking e no relatório da liderança.`),
      kit.texto(resumo),
      png ? (n.ativos.length ? kit.texto(`-# Em serviço: ${nomes}`) : null) : kit.texto(`### Em serviço agora • ${n.ativos.length}\n${listaTexto}`),
      kit.sep(),
      kit.linha(
        kit.botao({ id: 'ponto:entrar', rotulo: 'Entrar em serviço', estilo: 'sucesso', emoji: 'dot_verde' }),
        kit.botao({ id: 'ponto:sair', rotulo: 'Sair', estilo: 'perigo', emoji: 'dot_vermelho' }),
        kit.botao({ id: 'ponto:status', rotulo: 'Minhas horas', emoji: 'relogio' }),
        kit.botao({ id: 'ponto:top', rotulo: 'Ranking', emoji: 'ranking' }),
      ),
      kit.rodape(`${faccao} • atualiza sozinho a cada entrada e saída • fecha após ${cfg.ponto_max_horas || 12}h`),
    ])),
    ...(png ? { files: [{ attachment: png, name: 'ponto.jpg' }] } : {}),
  };
}

// Atualiza o painel público no máximo a cada 5 s por servidor
const pendentes = new Map();
function agendarPainel(client, gid, tentativa = 0) {
  if (pendentes.has(gid)) return;
  pendentes.set(gid, setTimeout(async () => {
    pendentes.delete(gid);
    // muitos servidores desenhando ao mesmo tempo: espera a fila andar (até 3 vezes) antes de abrir mão da imagem
    if (paineis.ocupado() && tentativa < 3) return agendarPainel(client, gid, tentativa + 1);
    try {
      const cfg = await cfgRepo.obter(gid);
      if (!cfg.ponto_msg_canal_id) return;
      const guild = client.guilds.cache.get(gid);
      if (!guild) return;
      const m = await dc.publicarOuEditar(client, cfg.ponto_msg_canal_id, cfg.ponto_msg_id, await painelPublico(guild, cfg));
      if (m && m.id !== cfg.ponto_msg_id) await cfgRepo.salvar(gid, { ponto_msg_id: m.id });
    } catch (e) { L.warn(`painel ao vivo de ${gid} não atualizou`, e?.message || e); }
  }, 5000 + tentativa * 10_000));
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

// cartao: mensagem pronta (cartaoLog) que vai para o canal de relatórios do ponto
function logar(client, cfg, cartao) {
  if (!cfg.canal_ponto_id) return;
  dc.enviar(client, cfg.canal_ponto_id, cartao);
}

async function encerrar(gid, uid, { auto = false } = {}) {
  return db.one(`UPDATE bate_ponto SET saida = NOW(), status = 'fechado', fechado_auto = $3
    WHERE id = (SELECT id FROM bate_ponto WHERE guild_id = $1 AND user_id = $2 AND status = 'aberto' ORDER BY entrada DESC LIMIT 1)
    RETURNING *`, [gid, uid, auto]);
}

// Publica o Bate-Ponto ao vivo num canal e guarda onde está (botão "Publicar" e Arquiteto)
async function publicarEm(guild, canalId) {
  const m = await dc.enviar(guild.client, canalId, await painelPublico(guild, await cfgRepo.obter(guild.id)));
  if (m) await cfgRepo.salvar(guild.id, { ponto_msg_canal_id: m.channelId, ponto_msg_id: m.id });
  return m;
}

module.exports = {
  nome: 'ponto',
  painel, painelPublico, ranking, emServico, publicarEm,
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
        logar(ctx.client, cfg, cartaoLog({ modulo: 'ponto', emoji: '🟢', titulo: 'Entrou em serviço', quem: ctx.uid, avatar: ctx.i.user.displayAvatarURL({ size: 128 }), linhas: [`**Horário:** ${ts(new Date(), 't')}`], cor: 0x10B981 }));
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
        logar(ctx.client, cfg, cartaoLog({ modulo: 'ponto', emoji: '🔴', titulo: 'Saiu de serviço', quem: ctx.uid, avatar: ctx.i.user.displayAvatarURL({ size: 128 }), linhas: [`**Duração:** ${tempo}`, `**Período:** ${ts(r.entrada, 't')} → ${ts(r.saida, 't')}`], cor: 0xEF4444 }));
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
    top: {
      perm: 'publico', modo: 'reply',
      run: async (ctx) => {
        const top = await ranking(ctx.gid, 7, 10);
        const pos = top.findIndex(t => t.user_id === ctx.uid);
        return ctx.responder(kit.msg(kit.painel('ponto', [
          kit.texto(`## ${T.e('ranking')} Ranking de horas • 7 dias`),
          kit.sep(),
          kit.texto(top.length ? top.map((t, i) => `${kit.medalha(i)} <@${t.user_id}> — **${duracao(t.seg * 1000)}**${t.user_id === ctx.uid ? ' ← você' : ''}`).join('\n') : '-# Ninguém bateu ponto nesta semana ainda.'),
          pos < 0 && top.length ? kit.texto('-# Você ainda não está no top 10 desta semana. Bora bater ponto!') : null,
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
      unico: (ctx) => ctx.valores[0],
      run: async (ctx) => {
        await ctx.adiar('update'); // a imagem ao vivo pode levar alguns segundos
        const m = await publicarEm(ctx.guild, ctx.valores[0]);
        if (!m) return ctx.erro('Não consegui publicar nesse canal. O KodaFive precisa de **Ver canal**, **Enviar mensagens** e **Anexar arquivos** nele.');
        ctx.feito(`Bate-ponto publicado em <#${m.channelId}>.`);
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
          logar(ctx.client, cfg, cartaoLog({ modulo: 'ponto', emoji: '🔴', titulo: 'Serviço encerrado pela liderança', quem: uid, avatar: avatarDe(ctx.client, uid), linhas: [`**Duração:** ${duracao(new Date(r.saida) - new Date(r.entrada))}`, `**Encerrado por:** <@${ctx.uid}>`], cor: 0xEF4444 }));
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
        logar(client, cfg, cartaoLog({ modulo: 'ponto', emoji: '⏱️', titulo: `Fechamento automático • ${lista.length}`, linhas: [`-# Ponto aberto por mais de ${cfg.ponto_max_horas || 12}h.`], lista: lista.slice(0, 30).map(f => `<@${f.user_id}> • ${duracao(new Date(f.saida) - new Date(f.entrada))}`).join('\n'), cor: 0xF59E0B }));
        agendarPainel(client, gid);
      });
    },
  }],
};
