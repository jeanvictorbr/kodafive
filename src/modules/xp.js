// Patentes e XP: mensagens, voz e farm viram progresso. /perfil mostra a carteira do membro.
const { SlashCommandBuilder, InteractionContextType } = require('discord.js');
const db = require('../core/db');
const kit = require('../ui/kit');
const nav = require('../ui/nav');
const T = require('../ui/theme');
const xp = require('../repo/xp');
const { criarCache } = require('../core/cache');
const { duracao } = require('../core/time');

const cooldown = criarCache({ ttl: 45_000, max: 20_000 }); // some sozinho: memória não cresce
const voz = criarCache({ ttl: 12 * 3_600_000, max: 20_000 });

async function cartao(gid, uid, user, cfg, guild) {
  const [x, horas, farm, promo] = await Promise.all([
    xp.de(gid, uid),
    db.one("SELECT COALESCE(SUM(EXTRACT(EPOCH FROM (COALESCE(saida, NOW()) - entrada))), 0)::int AS s FROM bate_ponto WHERE guild_id = $1 AND user_id = $2 AND entrada > NOW() - INTERVAL '30 days'", [gid, uid]),
    db.one("SELECT COALESCE(SUM(quantidade), 0)::int AS q FROM entregas_farm WHERE guild_id = $1 AND user_id = $2 AND status = 'validado'", [gid, uid]),
    require('./promocao').progresso(guild, uid).catch(() => null), // quanto falta para o próximo cargo
  ]);
  const prog = xp.progresso(x.xp);
  const prox = xp.PATENTES.find(p => p[0] > x.nivel);
  return kit.msg(kit.painel('xp', [
    kit.secao([
      `## ${T.e('xp')} ${xp.patente(x.nivel)}`,
      `<@${uid}> • nível **${x.nivel}**${x.posicao ? ` • #${x.posicao} da facção` : ''}\n-# ${cfg.nome_faccao && cfg.nome_faccao !== 'Nossa Facção' ? cfg.nome_faccao : ''}`,
    ], kit.thumb(user?.displayAvatarURL?.({ size: 256 }) || T.asset('logo/kodafive-icone.png'))),
    kit.sep(),
    kit.texto(`${kit.barra(prog.atual, prog.total, 14)}\n-# ${prog.atual}/${prog.total} XP para o nível ${x.nivel + 1}${prox ? ` • próxima patente: **${prox[1]}** no nível ${prox[0]}` : ''}`),
    kit.sep(),
    kit.texto(`⏱️ **${duracao(Number(horas.s) * 1000)}** de serviço em 30 dias\n📦 **${kit.num(farm.q)}** itens entregues no total\n✨ **${kit.num(x.xp)}** XP acumulado`),
    promo ? kit.sep() : null,
    promo ? kit.texto(promo) : null,
  ]));
}

async function painel(ctx) {
  const top = await db.rows('SELECT user_id, xp, nivel FROM membros WHERE guild_id = $1 ORDER BY xp DESC LIMIT 10', [ctx.gid]);
  return kit.msg(kit.painel('xp', [
    ...kit.cabecalho('xp', 'Patentes e XP', 'Atividade vira patente. Todo membro vê a própria carteira com **/perfil**.'),
    kit.sep(),
    kit.texto('**Como ganha XP**\n💬 Mensagens: 2 a 5 XP (no máximo 1 vez a cada 45 s)\n🎙️ Voz: 1 XP por minuto em call (até 60 por sessão)\n📦 Farm: 3 a 25 XP por entrega'),
    kit.texto(`**Patentes**\n-# ${xp.PATENTES.map(([n, p]) => `${p} (${n})`).join(' › ')}`),
    kit.sep(),
    kit.texto(top.length ? `### ${T.e('ranking')} Top 10\n${top.map((t, i) => `${kit.medalha(i)} <@${t.user_id}> • ${xp.patente(t.nivel)} • nv ${t.nivel} (${kit.num(t.xp)} XP)`).join('\n')}` : '-# Ninguém pontuou ainda.'),
    kit.sep(),
    nav.voltar([kit.botao({ id: 'xp:publicar', rotulo: 'Postar ranking no canal', emoji: 'publicar' })]),
  ]), { efemero: true });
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
    publicar: {
      run: async (ctx) => {
        const top = await db.rows('SELECT user_id, xp, nivel FROM membros WHERE guild_id = $1 ORDER BY xp DESC LIMIT 10', [ctx.gid]);
        await ctx.i.channel.send(kit.msg(kit.painel('xp', [
          kit.galeria(T.banner('xp')),
          kit.texto(`# ${T.e('ranking')} Ranking de patentes\n${top.map((t, i) => `${kit.medalha(i)} <@${t.user_id}> • **${xp.patente(t.nivel)}** • nível ${t.nivel}`).join('\n') || '-# Sem dados.'}`),
          kit.rodape('use /perfil para ver a sua carteira'),
        ]))).catch(() => null);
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
