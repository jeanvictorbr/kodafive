// Patentes e XP: mensagens, voz e farm viram progresso. /perfil mostra a carteira do membro.
const { SlashCommandBuilder, InteractionContextType } = require('discord.js');
const db = require('../core/db');
const kit = require('../ui/kit');
const { topoVivo } = require('../ui/topo');
const nav = require('../ui/nav');
const T = require('../ui/theme');
const xp = require('../repo/xp');
const { criarCache } = require('../core/cache');
const { duracao, ts, hojeBR } = require('../core/time');
const dc = require('../core/discord');
const paineis = require('../ui/paineis');

const cooldown = criarCache({ ttl: 45_000, max: 20_000 }); // some sozinho: memória não cresce
const voz = criarCache({ ttl: 12 * 3_600_000, max: 20_000 });

// ---------------------------------------------------------------- /perfil (cartão de jogador)
const DIA = 86_400_000;
const ABAS = [['perfil', 'Perfil'], ['conquistas', 'Conquistas'], ['historico', 'Histórico'], ['ranking', 'Ranking']];
const nomeFaccao = (guild, cfg) => (cfg.nome_faccao && cfg.nome_faccao !== 'Nossa Facção' ? cfg.nome_faccao : guild?.name || '');
const semente = (s) => [...String(s)].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 2147483647, 7);
const imagens = criarCache({ ttl: 60_000, max: 40 }); // trocar de aba e voltar não redesenha

// Conquistas automáticas: ninguém precisa configurar nada
const CONQUISTAS = [
  { id: 'sequencia', e: '🔥', cor: '#FDE68A', nome: (v) => `${v} dias seguidos`, como: 'Bata ponto 3 dias seguidos' },
  { id: 'topfarm', e: '📦', cor: '#A5F3FC', nome: () => 'Top 3 farm', como: 'Fique entre os 3 que mais entregaram farm na semana' },
  { id: 'maratona', e: '⏱️', cor: '#FDBA74', nome: () => '40h no mês', como: 'Some 40 horas de serviço em 30 dias' },
  { id: 'topxp', e: '🏅', cor: '#F0ABFC', nome: () => 'Top 3 da facção', como: 'Fique entre os 3 com mais XP' },
  { id: 'fichalimpa', e: '⚖️', cor: '#BBF7D0', nome: () => 'Ficha limpa', como: 'Passe 30 dias na facção sem punição' },
  { id: 'veterano', e: '🎖️', cor: '#C4B5FD', nome: () => 'Veterano', como: 'Complete 6 meses no servidor' },
];

function sequencia(entradas) {
  const dias = new Set(entradas.map(e => hojeBR(new Date(e))));
  let n = 0;
  // vale a sequência que termina hoje ou ontem (quem ainda não bateu ponto hoje não perde)
  const inicio = dias.has(hojeBR()) ? 0 : 1;
  for (let i = inicio; i < 31; i++) { if (dias.has(hojeBR(new Date(Date.now() - i * DIA)))) n++; else break; }
  return n;
}

async function dados(gid, uid, guild) {
  const [x, n, farm7, entradas, m] = await Promise.all([
    xp.de(gid, uid),
    db.one(`SELECT
      (SELECT COALESCE(SUM(EXTRACT(EPOCH FROM (COALESCE(saida, NOW()) - entrada))), 0)::int FROM bate_ponto WHERE guild_id = $1 AND user_id = $2 AND entrada > NOW() - INTERVAL '30 days') AS seg30,
      (SELECT COALESCE(SUM(quantidade), 0)::int FROM entregas_farm WHERE guild_id = $1 AND user_id = $2 AND status = 'validado') AS farm,
      (SELECT COUNT(*)::int FROM conduta WHERE guild_id = $1 AND user_id = $2 AND tipo IN ('advertencia', 'suspensao', 'multa', 'expulsao') AND data > NOW() - INTERVAL '30 days') AS pun`, [gid, uid]),
    db.rows(`SELECT user_id FROM entregas_farm WHERE guild_id = $1 AND status = 'validado' AND data_registro > NOW() - INTERVAL '7 days'
      GROUP BY user_id HAVING SUM(quantidade) > 0 ORDER BY SUM(quantidade) DESC LIMIT 3`, [gid]),
    db.rows("SELECT entrada FROM bate_ponto WHERE guild_id = $1 AND user_id = $2 AND entrada > NOW() - INTERVAL '32 days' ORDER BY entrada DESC LIMIT 400", [gid, uid]),
    dc.membro(guild, uid),
  ]);
  const diasCasa = m?.joinedTimestamp ? Math.floor((Date.now() - m.joinedTimestamp) / DIA) : 0;
  const seq = sequencia(entradas.map(e => e.entrada));
  const tem = {
    sequencia: seq >= 3 ? seq : 0,
    topfarm: farm7.some(f => f.user_id === uid),
    maratona: Number(n.seg30) >= 40 * 3600,
    topxp: x.xp > 0 && x.posicao && x.posicao <= 3,
    fichalimpa: diasCasa >= 30 && !n.pun,
    veterano: diasCasa >= 180,
  };
  const conquistas = CONQUISTAS.map(c => ({ ...c, ok: !!tem[c.id], texto: c.nome(tem[c.id]) }));
  return { x, seg30: Number(n.seg30), farm: Number(n.farm), conquistas, membro: m };
}

const botoesAbas = (uid, atual) => kit.linha(ABAS.map(([id, rotulo]) =>
  kit.botao({ id: `xp:aba:${uid}:${id}`, rotulo, estilo: id === atual ? 'primario' : 'secundario', desativado: id === atual })));

async function cartao(gid, uid, user, cfg, guild, aba = 'perfil') {
  if (!ABAS.some(a => a[0] === aba)) aba = 'perfil';
  const d = await dados(gid, uid, guild);
  const { x } = d;
  const nome = d.membro?.displayName || user?.globalName || user?.username || 'Membro';
  const thumb = user?.displayAvatarURL?.({ size: 256 }) || T.asset('logo/kodafive-icone.png');
  const prog = xp.progresso(x.xp);
  const prox = xp.PATENTES.find(p => p[0] > x.nivel);
  const topo = (titulo) => kit.secao([`## ${titulo}`, `<@${uid}> • ${xp.patente(x.nivel)} • nível **${x.nivel}**${x.posicao ? ` • #${x.posicao} da facção` : ''}`], kit.thumb(thumb));

  if (aba === 'conquistas') {
    const feitas = d.conquistas.filter(c => c.ok).length;
    return { ...kit.msg(kit.painel('xp', [
      topo(`🏆 Conquistas • ${feitas} de ${d.conquistas.length}`),
      kit.sep(),
      kit.texto(d.conquistas.map(c => `${c.ok ? kit.selo('verde') : '🔒'} ${c.e} **${c.ok ? c.texto : c.nome(3)}**\n-# ${c.ok ? 'Conquistada' : c.como}`).join('\n')),
      kit.texto('-# As conquistas são calculadas sozinhas, todo dia, com o ponto, o farm, o XP e a conduta.'),
      botoesAbas(uid, aba),
    ]), { efemero: true }), attachments: [] };
  }

  if (aba === 'historico') {
    const [pontos, entregas] = await Promise.all([
      db.rows('SELECT entrada, saida FROM bate_ponto WHERE guild_id = $1 AND user_id = $2 ORDER BY entrada DESC LIMIT 6', [gid, uid]),
      db.rows(`SELECT e.quantidade, e.data_registro, m.item_nome FROM entregas_farm e LEFT JOIN meta_farm_config m ON m.id = e.meta_id
        WHERE e.guild_id = $1 AND e.user_id = $2 AND e.status = 'validado' ORDER BY e.data_registro DESC LIMIT 5`, [gid, uid]),
    ]);
    const promos = await db.rows(`SELECT cargo_para_id, decidido_em FROM promo_sugestoes WHERE guild_id = $1 AND user_id = $2 AND status = 'promovido'
      ORDER BY decidido_em DESC LIMIT 3`, [gid, uid]).catch(() => []);
    return { ...kit.msg(kit.painel('xp', [
      topo('🗂️ Histórico'),
      kit.sep(),
      kit.texto(`**${T.e('ponto')} Serviço**\n${pontos.map(p => `${p.saida ? '▫️' : kit.selo('verde')} ${ts(p.entrada, 'f')} • ${p.saida ? duracao(new Date(p.saida) - new Date(p.entrada)) : 'em serviço agora'}`).join('\n') || '-# Nenhum ponto registrado.'}`),
      kit.texto(`**${T.e('farm')} Farm**\n${entregas.map(e => `▫️ ${kit.num(e.quantidade)}x ${e.item_nome || 'item'} • ${ts(e.data_registro, 'R')}`).join('\n') || '-# Nenhuma entrega registrada.'}`),
      promos.length ? kit.texto(`**${T.e('promocao')} Promoções**\n${promos.map(p => `⬆️ <@&${p.cargo_para_id}> • ${ts(p.decidido_em, 'D')}`).join('\n')}`) : null,
      botoesAbas(uid, aba),
    ]), { efemero: true }), attachments: [] };
  }

  if (aba === 'ranking') {
    const top = await db.rows('SELECT user_id, xp, nivel FROM membros WHERE guild_id = $1 ORDER BY xp DESC LIMIT 10', [gid]);
    const dentro = top.some(t => t.user_id === uid);
    return { ...kit.msg(kit.painel('xp', [
      topo(`${T.e('ranking')} Ranking da facção`),
      kit.sep(),
      kit.texto(top.length ? top.map((t, i) => `${kit.medalha(i)} <@${t.user_id}> • ${xp.patente(t.nivel)} • nv ${t.nivel}${t.user_id === uid ? ' **← você**' : ''}`).join('\n') : '-# Ninguém pontuou ainda.'),
      !dentro && x.posicao ? kit.texto(`-# Posição de <@${uid}>: **#${x.posicao}** com ${kit.num(x.xp)} XP`) : null,
      botoesAbas(uid, aba),
    ]), { efemero: true }), attachments: [] };
  }

  // ---- aba principal: cartão em imagem + rumo ao próximo cargo
  const [promo] = await Promise.all([require('./promocao').progressoDados(guild, uid).catch(() => null)]);
  const chave = `perfil:${gid}:${uid}`;
  let png = imagens.get(chave);
  if (!png) {
    png = await paineis.perfil(chave, {
      nome, avatarUrl: user?.displayAvatarURL?.({ extension: 'png', size: 256 }) || null, faccao: nomeFaccao(guild, cfg) || 'Facção',
      posicao: x.posicao, nivel: x.nivel, pctNivel: prog.atual / prog.total, patente: xp.patente(x.nivel),
      prox: prox ? { patente: prox[1], nivel: prox[0] } : null, semente: semente(gid),
      stats: [{ rotulo: 'Serviço 30d', valor: `${Math.floor(d.seg30 / 3600)}h` }, { rotulo: 'Farm total', valor: kit.num(d.farm) }, { rotulo: 'XP', valor: kit.num(x.xp) }],
      conquistas: d.conquistas.filter(c => c.ok).map(c => ({ texto: c.texto, cor: c.cor })),
    });
    if (png) imagens.set(chave, png);
  }

  const rumo = promo
    ? [
      kit.texto(`### ${T.e('promocao')} Rumo a <@&${promo.r.cargo_para_id}>\n${kit.barraViva(promo.av.pct, { cor: 'v' })}\n` +
        [...promo.av.itens.map(i => `${kit.selo(i.ok ? 'verde' : 'amarelo')} **${i.rotulo.replace(/ em 30 dias| no servidor|de XP/g, '').trim()}** ${kit.num(i.atual)}${i.un || ''}/${kit.num(i.meta)}${i.un || ''}`),
          promo.av.conduta ? `${kit.selo(promo.av.conduta.ok ? 'verde' : 'vermelho')} **Conduta**` : null].filter(Boolean).join('  ')),
      kit.texto(`-# ${require('./promocao').oQueFalta(promo.av)}`),
    ]
    : [kit.texto(`### ${T.e('xp')} Rumo ao nível ${x.nivel + 1}\n${kit.barraViva(prog.atual / prog.total, { cor: 'r' })}\n-# Faltam ${prog.total - prog.atual} XP${prox ? ` • próxima patente: **${prox[1]}** no nível ${prox[0]}` : ''}`)];
  const conquistasTxt = d.conquistas.filter(c => c.ok).map(c => `${c.e} ${c.texto}`).join(' • ');

  return {
    ...kit.msg(kit.painel('xp', [
      png ? kit.galeria('attachment://perfil.jpg') : kit.secao([
        `## ${T.e('xp')} ${xp.patente(x.nivel)}`,
        `<@${uid}> • nível **${x.nivel}**${x.posicao ? ` • #${x.posicao} da facção` : ''}\n-# ${nomeFaccao(guild, cfg)}`,
      ], kit.thumb(thumb)),
      png ? null : kit.texto(`⏱️ **${duracao(d.seg30 * 1000)}** de serviço em 30 dias\n📦 **${kit.num(d.farm)}** itens entregues no total\n✨ **${kit.num(x.xp)}** XP acumulado${conquistasTxt ? `\n🏆 ${conquistasTxt}` : ''}`),
      botoesAbas(uid, 'perfil'),
      kit.sep(),
      ...rumo,
    ]), { efemero: true }),
    ...(png ? { files: [{ attachment: png, name: 'perfil.jpg' }] } : { attachments: [] }),
  };
}

async function painel(ctx) {
  const top = await db.rows('SELECT user_id, xp, nivel FROM membros WHERE guild_id = $1 ORDER BY xp DESC LIMIT 10', [ctx.gid]);
  const tot = await db.one('SELECT COUNT(*)::int AS n, COALESCE(SUM(xp), 0)::bigint AS s FROM membros WHERE guild_id = $1 AND xp > 0', [ctx.gid]).catch(() => null);
  const t = await topoVivo(ctx.guild, 'xp', {
    titulo: 'Patentes e XP', sub: 'Atividade vira patente. Todo membro vê a própria carteira com /perfil.',
    kpis: [
      { rotulo: 'Membros pontuando', valor: tot ? tot.n : '—' },
      { rotulo: 'XP da facção', valor: tot ? kit.num(tot.s) : '—' },
      { rotulo: 'Patente mais alta', valor: top[0] ? xp.patente(top[0].nivel) : '—' },
    ],
  });
  return { ...kit.msg(kit.painel('xp', [
    ...t.itens,
    kit.sep(),
    kit.texto('**Como ganha XP**\n💬 Mensagens: 2 a 5 XP (no máximo 1 vez a cada 45 s)\n🎙️ Voz: 1 XP por minuto em call (até 60 por sessão)\n📦 Farm: 3 a 25 XP por entrega'),
    kit.texto(`**Patentes**\n-# ${xp.PATENTES.map(([n, p]) => `${p} (${n})`).join(' › ')}`),
    kit.sep(),
    kit.texto(top.length ? `### ${T.e('ranking')} Top 10\n${top.map((t, i) => `${kit.medalha(i)} <@${t.user_id}> • ${xp.patente(t.nivel)} • nv ${t.nivel} (${kit.num(t.xp)} XP)`).join('\n')}` : '-# Ninguém pontuou ainda.'),
    kit.sep(),
    nav.voltar([kit.botao({ id: 'xp:publicar', rotulo: 'Postar ranking no canal', emoji: 'publicar' })]),
  ]), { efemero: true }), ...t.anexo };
}

module.exports = {
  nome: 'xp',
  painel, cartao,
  comandos: [{
    perm: 'publico',
    dados: new SlashCommandBuilder().setName('perfil').setDescription('Mostra a carteira de um membro: patente, XP, horas e farm.')
      .addUserOption(o => o.setName('membro').setDescription('Deixe vazio para ver a sua')).setContexts(InteractionContextType.Guild),
    run: async (ctx) => {
      const u = ctx.i.options.getUser('membro') || ctx.i.user;
      if (u.bot) return ctx.info('Bots não têm patente.');
      const p = await cartao(ctx.gid, u.id, u, await ctx.cfg(), ctx.guild);
      return ctx.responder(p);
    },
  }],
  rotas: {
    // abas do /perfil (mensagem só de quem abriu)
    aba: {
      perm: 'publico', modo: 'update',
      run: async (ctx, [uid, aba]) => {
        if (!uid || uid.length > 25) return ctx.erro('Perfil inválido.');
        const user = await ctx.client.users.fetch(uid).catch(() => null);
        if (!user) return ctx.erro('Não encontrei esse membro. Talvez ele tenha saído do servidor.');
        return ctx.atualizar(await cartao(ctx.gid, uid, user, await ctx.cfg(), ctx.guild, aba));
      },
    },
    publicar: {
      unico: (ctx) => ctx.i.channelId,
      adiar: 'reply', // consulta + envio no canal passam de 2 s às vezes
      run: async (ctx) => {
        const top = await db.rows('SELECT user_id, xp, nivel FROM membros WHERE guild_id = $1 ORDER BY xp DESC LIMIT 10', [ctx.gid]);
        const postado = await ctx.i.channel.send(kit.msg(kit.painel('xp', [
          kit.galeria(T.banner('xp')),
          kit.texto(`# ${T.e('ranking')} Ranking de patentes\n${top.map((t, i) => `${kit.medalha(i)} <@${t.user_id}> • **${xp.patente(t.nivel)}** • nível ${t.nivel}`).join('\n') || '-# Sem dados.'}`),
          kit.rodape('use /perfil para ver a sua carteira'),
        ]))).catch(() => null);
        if (!postado) return ctx.erro('Não consegui postar o ranking neste canal. Confira as permissões do bot.');
        ctx.feito('Ranking postado neste canal.');
        return ctx.ok('Ranking postado neste canal.');
      },
    },
  },
  eventos: {
    messageCreate: async (msg) => {
      if (!msg.guildId || msg.author.bot || msg.system) return;
      const k = `${msg.guildId}:${msg.author.id}`;
      if (cooldown.has(k)) return;
      cooldown.set(k, 1);
      await xp.somar(msg.guildId, msg.author.id, 2 + Math.floor(Math.random() * 4));
    },
    voiceStateUpdate: async (antes, depois) => {
      const m = depois.member || antes.member;
      if (!m || m.user.bot) return;
      const k = `${depois.guild.id}:${m.id}`;
      if (!antes.channelId && depois.channelId) voz.set(k, Date.now());
      if (antes.channelId && !depois.channelId) {
        const t = voz.get(k);
        voz.delete(k);
        if (!t) return;
        const min = Math.floor((Date.now() - t) / 60000);
        if (min >= 1) await xp.somar(depois.guild.id, m.id, Math.min(60, min));
      }
    },
  },
};
