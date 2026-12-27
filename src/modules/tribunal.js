// Tribunal: multa, advertência e suspensão com prazo real (cargo aplicado e retirado sozinho) + dossiê do membro.
const { ContextMenuCommandBuilder, ApplicationCommandType, InteractionContextType } = require('discord.js');
const db = require('../core/db');
const kit = require('../ui/kit');
const { cartaoDM } = require('../ui/dm');
const { cartaoLog, avatarDe } = require('../ui/logcard');
const { topoVivo } = require('../ui/topo');
const nav = require('../ui/nav');
const T = require('../ui/theme');
const cfgRepo = require('../repo/config');
const xp = require('../repo/xp');
const dc = require('../core/discord');
const { ts, duracao } = require('../core/time');
const { emLotes } = require('../core/scheduler');
const rede = require('./rede');

const TIPOS = {
  multa: { nome: 'Multa', e: '💸', cor: 0xF59E0B },
  advertencia: { nome: 'Advertência', e: '⚠️', cor: 0xF97316 },
  suspensao: { nome: 'Suspensão', e: '⛓️', cor: 0xEF4444 },
  expulsao: { nome: 'Expulsão', e: '🚪', cor: 0x991B1B },
};
const ACOES_EXPULSAO = {
  cargos: 'Tirar todos os cargos (fica no servidor)',
  kick: 'Expulsar do servidor',
  ban: 'Banir do servidor',
};
const DURACOES = [['6', '6 horas'], ['12', '12 horas'], ['24', '1 dia'], ['72', '3 dias'], ['168', '7 dias']];

function modalPunicao(tipo, uid, nome, naRede = false) {
  const campos = [];
  if (tipo === 'multa') campos.push(kit.campoTexto({ id: 'valor', rotulo: 'Valor da multa', max: 12, placeholder: 'Ex.: 50000' }));
  if (tipo === 'suspensao') campos.push(kit.campoEscolha({ id: 'horas', rotulo: 'Duração', opcoes: DURACOES.map(([v, r], i) => ({ valor: v, rotulo: r, padrao: i === 2 })) }));
  campos.push(kit.campoTexto({ id: 'motivo', rotulo: 'Motivo', longo: true, min: 3, max: 500, placeholder: 'Descreva o ocorrido. O membro recebe esse texto.' }));
  if (tipo === 'expulsao') {
    campos.push(kit.campoEscolha({ id: 'acao', rotulo: 'O que fazer com o membro', opcoes: Object.entries(ACOES_EXPULSAO).map(([v, r], i) => ({ valor: v, rotulo: r, padrao: i === 0 })) }));
    if (naRede) {
      campos.push(kit.campoEscolha({ id: 'rede', rotulo: 'Compartilhar na Rede KodaFive?', descricao: 'Outras facções da rede são alertadas. O nome da sua facção não aparece.', opcoes: [
        { valor: 'nao', rotulo: 'Não compartilhar', padrao: true },
        ...Object.entries(rede.CATEGORIAS).map(([v, c]) => ({ valor: v, rotulo: `Sim: ${c.nome}` })),
      ] }));
      campos.push(kit.campoTexto({ id: 'resumo', rotulo: 'Resumo para a rede (opcional)', max: 140, obrigatorio: false,
        descricao: 'Só se compartilhar. Sem nomes, links ou dados pessoais.', placeholder: 'Ex.: passou a localização do QG para a rival.' }));
    }
  }
  return kit.modal({ id: `tribunal:aplicar:${tipo}:${uid}`, titulo: `${TIPOS[tipo].nome} • ${String(nome || '').slice(0, 25)}`, campos });
}

function cardPunicao(c, alvo, juiz, extra = {}) {
  const t = TIPOS[c.tipo];
  return kit.painel('tribunal', [
    kit.secao([
      `## ${t.e} ${t.nome} #${c.id}`,
      `**Membro:** <@${c.user_id}>\n**Aplicada por:** <@${juiz}>`,
    ], kit.thumb(alvo?.displayAvatarURL?.({ size: 128 }) || T.asset('logo/kodafive-icone.png'))),
    kit.sep(),
    kit.texto([
      c.tipo === 'multa' ? `**Valor:** ${kit.num(c.valor)}` : null,
      c.tipo === 'suspensao' ? `**Duração:** ${duracao(c.duracao_horas * 3_600_000)} • termina ${ts(c.expira_em, 'f')} (${ts(c.expira_em, 'R')})` : null,
      extra.acao ? `**Medida:** ${extra.acao}` : null,
      `**Motivo:** ${c.motivo}`,
      extra.rede ? `${T.e('rede')} **Compartilhado na Rede KodaFive**` : null,
    ].filter(Boolean).join('\n')),
    kit.rodape(ts(c.data, 'f')),
  ], { cor: t.cor });
}

async function aplicar(ctx, tipo, uid) {
  if (!TIPOS[tipo]) return ctx.erro('Tipo de punição inválido.');
  if (tipo === 'expulsao') await ctx.adiar('reply'); // avisos e remoção podem passar de 3 s
  const cfg = await ctx.cfg();
  const motivo = ctx.campo('motivo');
  const valor = tipo === 'multa' ? parseInt(ctx.campo('valor').replace(/\D/g, ''), 10) || 0 : 0;
  const horas = tipo === 'suspensao' ? Math.min(720, parseInt(ctx.escolha('horas') || '24', 10)) : 0;
  if (tipo === 'multa' && valor <= 0) return ctx.erro('Informe um valor válido para a multa.');
  if (uid === ctx.uid) return ctx.erro('Você não pode aplicar punição em si mesmo.');
  const alvo = await dc.membro(ctx.guild, uid);
  if (alvo?.user?.bot) return ctx.erro('Bots não podem ser punidos.');

  const c = await db.one(`INSERT INTO conduta (guild_id, user_id, tipo, motivo, valor, duracao_horas, aplicado_por, ativa, expira_em)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8, CASE WHEN $6 > 0 THEN NOW() + make_interval(hours => $6) END) RETURNING *`,
  [ctx.gid, uid, tipo, motivo, valor, horas, ctx.uid, tipo === 'suspensao']);
  ctx.feito(`**${TIPOS[tipo].nome} #${c.id}** registrada para <@${uid}>.`);

  if (tipo === 'expulsao') {
    const acao = ACOES_EXPULSAO[ctx.escolha('acao')] ? ctx.escolha('acao') : 'cargos';
    return expulsar(ctx, c, alvo, cfg, { acao, categoria: ctx.escolha('rede'), resumo: ctx.campo('resumo') });
  }

  const avisos = [];
  if (tipo === 'suspensao') {
    if (!cfg.cargo_suspenso_id) avisos.push('Sem **cargo de suspenso** configurado: a suspensão ficou só registrada.');
    else if (alvo) await alvo.roles.add(cfg.cargo_suspenso_id, `Suspensão #${c.id}`).catch(() => avisos.push('Não consegui aplicar o cargo de suspenso (posição do cargo do bot).'));
  }
  const card = cardPunicao(c, alvo?.user, ctx.uid);
  if (cfg.canal_log_tribunal_id) dc.enviar(ctx.client, cfg.canal_log_tribunal_id, kit.msg(card));
  else avisos.push('Sem canal de registros do Tribunal configurado.');
  // DM em segundo plano: o juiz recebe a confirmação na hora
  if (alvo) dc.dm(alvo.user, kit.msg(kit.painel('tribunal', [
    kit.texto(`## ${TIPOS[tipo].e} Você recebeu uma ${TIPOS[tipo].nome.toLowerCase()}\nFacção **${cfg.nome_faccao || ctx.guild.name}**`),
    ...card.components.slice(1),
  ], { cor: TIPOS[tipo].cor })));
  cfgRepo.auditar(ctx.gid, ctx.uid, `tribunal.${tipo}`, uid);
  return ctx.responder(kit.msg([
    kit.painel('tribunal', [kit.texto(`✅ **${TIPOS[tipo].nome} #${c.id} registrada.** ${alvo ? 'O membro está sendo avisado por DM.' : '-# O membro não está no servidor.'}${avisos.length ? `\n-# ⚠️ ${avisos.join('\n-# ⚠️ ')}` : ''}`)], { cor: 0x10B981 }),
  ], { efemero: true }));
}

// Expulsão: registra na rede (se pedido), avisa o membro por DM e só então aplica a medida.
async function expulsar(ctx, c, alvo, cfg, { acao, categoria, resumo }) {
  const avisos = [], feito = [];
  let naRede = false;
  if (categoria && categoria !== 'nao') {
    const r = await rede.registrar({ client: ctx.client, guild: ctx.guild, uid: c.user_id, categoria, resumo, por: ctx.uid, condutaId: c.id });
    if (r.erro) avisos.push(`Rede: ${r.erro}`);
    else { naRede = true; await r.dm; feito.push(`${T.e('rede')} Registrado na Rede KodaFive (#${r.registro.id})`); }
  }
  const card = cardPunicao(c, alvo?.user, ctx.uid, { acao: ACOES_EXPULSAO[acao], rede: naRede });
  // a DM vai antes da remoção: depois do kick/ban o bot não consegue mais falar com a pessoa
  if (alvo) await dc.dm(alvo.user, kit.msg(kit.painel('tribunal', [
    kit.texto(`## 🚪 Você foi expulso da facção\nFacção **${cfg.nome_faccao || ctx.guild.name}**`),
    ...card.components.slice(1),
  ], { cor: TIPOS.expulsao.cor })));

  const motivoAudit = `KodaFive • expulsão #${c.id} por ${ctx.i.user.tag || ctx.uid}`.slice(0, 500);
  if (acao === 'ban') {
    const ok = await ctx.guild.members.ban(c.user_id, { reason: motivoAudit }).then(() => true).catch(() => false);
    if (ok) feito.push('🔨 Banido do servidor');
    else avisos.push('Não consegui banir: o bot precisa da permissão **Banir membros** e de um cargo acima do membro.');
  } else if (!alvo) {
    avisos.push('O membro não está mais no servidor: a expulsão ficou só registrada.');
  } else if (acao === 'kick') {
    const ok = await alvo.kick(motivoAudit).then(() => true).catch(() => false);
    if (ok) feito.push('👢 Expulso do servidor');
    else avisos.push('Não consegui expulsar: o bot precisa da permissão **Expulsar membros** e de um cargo acima do membro.');
  } else {
    const ids = [...alvo.roles.cache.values()].filter(r => r && r.id !== ctx.gid && !r.managed && r.editable !== false).map(r => r.id);
    const ok = ids.length ? await alvo.roles.remove(ids, motivoAudit).then(() => true).catch(() => false) : false;
    if (ok) feito.push(`🎖️ ${ids.length} ${ids.length === 1 ? 'cargo retirado' : 'cargos retirados'}`);
    else avisos.push(ids.length ? 'Não consegui retirar os cargos (posição do cargo do bot).' : 'O membro não tinha cargos que eu consiga retirar.');
  }

  if (cfg.canal_log_tribunal_id) dc.enviar(ctx.client, cfg.canal_log_tribunal_id, kit.msg(card));
  else avisos.push('Sem canal de registros do Tribunal configurado.');
  cfgRepo.auditar(ctx.gid, ctx.uid, `tribunal.expulsao.${acao}`, c.user_id);
  return ctx.responder(kit.msg([
    kit.painel('tribunal', [kit.texto(`✅ **Expulsão #${c.id} registrada** • <@${c.user_id}>` +
      (feito.length ? `\n${feito.join('\n')}` : '') + (avisos.length ? `\n-# ⚠️ ${avisos.join('\n-# ⚠️ ')}` : ''))], { cor: 0x10B981 }),
  ], { efemero: true }));
}

async function encerrarSuspensao(client, c, { por } = {}) {
  const cfg = await cfgRepo.obter(c.guild_id);
  const guild = client.guilds.cache.get(c.guild_id);
  const m = guild ? await dc.membro(guild, c.user_id) : null;
  const outra = await db.one("SELECT 1 FROM conduta WHERE guild_id = $1 AND user_id = $2 AND tipo = 'suspensao' AND ativa = true AND id <> $3", [c.guild_id, c.user_id, c.id]);
  if (m && cfg.cargo_suspenso_id && !outra) await m.roles.remove(cfg.cargo_suspenso_id, `Fim da suspensão #${c.id}`).catch(() => {});
  if (cfg.canal_log_tribunal_id) dc.enviar(client, cfg.canal_log_tribunal_id, cartaoLog({ modulo: 'tribunal', emoji: '🔓', titulo: `Suspensão #${c.id} encerrada`, quem: c.user_id, avatar: m?.user?.displayAvatarURL?.({ size: 128 }) || avatarDe(client, c.user_id), linhas: [por ? `**Revogada por:** <@${por}>` : '**Motivo:** prazo cumprido'], cor: 0x10B981 }));
  if (m) dc.dm(m.user, cartaoDM({ modulo: 'tribunal', emoji: '🔓', titulo: 'Suspensão encerrada', guild, faccao: cfg.nome_faccao || guild.name, cor: 0x10B981,
    texto: 'Sua suspensão terminou e o seu acesso foi restabelecido.\nBem-vindo de volta.' }));
}

async function dossie(ctx, uid) {
  const m = await dc.membro(ctx.guild, uid);
  const user = m?.user || await ctx.client.users.fetch(uid).catch(() => null);
  const cfg = await ctx.cfg();
  const naRede = !!(await rede.participa(ctx.gid));
  const [cond, horas, farm, ficha, x, alertaRede, promos] = await Promise.all([
    db.rows('SELECT * FROM conduta WHERE guild_id = $1 AND user_id = $2 ORDER BY data DESC LIMIT 8', [ctx.gid, uid]),
    db.one("SELECT COALESCE(SUM(EXTRACT(EPOCH FROM (COALESCE(saida, NOW()) - entrada))), 0)::int AS s, MAX(entrada) AS ultimo FROM bate_ponto WHERE guild_id = $1 AND user_id = $2 AND entrada > NOW() - INTERVAL '30 days'", [ctx.gid, uid]),
    db.one("SELECT COALESCE(SUM(quantidade), 0)::int AS q FROM entregas_farm WHERE guild_id = $1 AND user_id = $2 AND status = 'validado' AND data_registro >= $3", [ctx.gid, uid, cfg.farm_ciclo_inicio || new Date(0)]),
    db.one("SELECT nome_rp, passaporte, recrutador_id, data_registro FROM recrutamento WHERE guild_id = $1 AND user_id = $2 AND status = 'aprovado' ORDER BY id DESC LIMIT 1", [ctx.gid, uid]),
    xp.de(ctx.gid, uid),
    naRede ? rede.consultar(uid, ctx.gid) : null,
    db.rows("SELECT cargo_para_id, decidido_em FROM promo_sugestoes WHERE guild_id = $1 AND user_id = $2 AND status = 'promovido' ORDER BY decidido_em DESC LIMIT 3", [ctx.gid, uid]),
  ]);
  const ativa = cond.find(c => c.tipo === 'suspensao' && c.ativa);
  const contagem = (t) => cond.filter(c => c.tipo === t).length;
  return kit.msg(kit.painel('tribunal', [
    kit.secao([
      `## 🗂️ Dossiê • ${m?.displayName || user?.username || uid}`,
      `<@${uid}>${ativa ? ` • ⛓️ **suspenso** até ${ts(ativa.expira_em, 'f')}` : ''}\n-# ${m ? `No servidor desde ${ts(m.joinedAt, 'D')}` : 'Não está mais no servidor'}`,
    ], kit.thumb(user?.displayAvatarURL?.({ size: 256 }) || T.asset('logo/kodafive-icone.png'))),
    kit.sep(),
    kit.texto([
      ficha ? `🪪 **${ficha.nome_rp || '—'}** • passaporte \`${ficha.passaporte}\`${ficha.recrutador_id ? ` • recrutado por <@${ficha.recrutador_id}>` : ''}` : '🪪 Sem ficha aprovada registrada',
      `🏅 **${xp.patente(x.nivel)}** • nível ${x.nivel} (${kit.num(x.xp)} XP)${x.posicao ? ` • #${x.posicao} no ranking` : ''}`,
      `⏱️ **${duracao(Number(horas.s) * 1000)}** de serviço em 30 dias${horas.ultimo ? ` • último ponto ${ts(horas.ultimo, 'R')}` : ''}`,
      `📦 **${kit.num(farm.q)}** itens entregues no ciclo atual`,
      promos.length ? `${T.e('promocao')} Promoções: ${promos.map(p => `<@&${p.cargo_para_id}> ${ts(p.decidido_em, 'd')}`).join(' • ')}` : null,
      naRede && !alertaRede?.total ? `${T.e('rede')} Nada consta na Rede KodaFive` : null,
    ].filter(Boolean).join('\n')),
    alertaRede?.total ? kit.sep() : null,
    alertaRede?.total ? rede.blocoAlerta(alertaRede) : null,
    kit.sep(),
    kit.texto(`### ⚖️ Histórico • ${contagem('multa')} multas • ${contagem('advertencia')} advertências • ${contagem('suspensao')} suspensões${contagem('expulsao') ? ` • ${contagem('expulsao')} expulsões` : ''}\n` +
      (cond.length ? cond.map(c => `${TIPOS[c.tipo]?.e || '•'} **#${c.id}** ${ts(c.data, 'd')} — ${c.motivo.slice(0, 80)}${c.tipo === 'multa' ? ` (${kit.num(c.valor)})` : ''}`).join('\n') : '-# Ficha limpa.')),
    kit.sep(),
    kit.linha(
      kit.botao({ id: `tribunal:modal:multa:${uid}`, rotulo: 'Multar', emoji: { name: '💸' } }),
      kit.botao({ id: `tribunal:modal:advertencia:${uid}`, rotulo: 'Advertir', emoji: { name: '⚠️' } }),
      kit.botao({ id: `tribunal:modal:suspensao:${uid}`, rotulo: 'Suspender', estilo: 'perigo', emoji: { name: '⛓️' } }),
      kit.botao({ id: `tribunal:modal:expulsao:${uid}`, rotulo: 'Expulsar', estilo: 'perigo', emoji: { name: '🚪' } }),
      ativa ? kit.botao({ id: `tribunal:revogar:${ativa.id}`, rotulo: 'Revogar suspensão', estilo: 'sucesso', emoji: { name: '🔓' } }) : null,
    ),
    naRede ? kit.linha(kit.botao({ id: `rede:registrar_modal:${uid}`, rotulo: 'Registrar na Rede', emoji: 'rede' })) : null,
  ]), { efemero: true });
}

async function painel(ctx) {
  const cfg = await ctx.cfg();
  const [stats, recentes] = await Promise.all([
    db.rows("SELECT tipo, COUNT(*)::int AS n FROM conduta WHERE guild_id = $1 AND data > NOW() - INTERVAL '30 days' GROUP BY tipo", [ctx.gid]),
    db.rows("SELECT id, tipo, user_id, data FROM conduta WHERE guild_id = $1 ORDER BY data DESC LIMIT 5", [ctx.gid]),
  ]);
  const n = (t) => stats.find(s => s.tipo === t)?.n || 0;
  const ativas = await db.one("SELECT COUNT(*)::int AS n FROM conduta WHERE guild_id = $1 AND tipo = 'suspensao' AND ativa = true", [ctx.gid]);
  const total30 = stats.reduce((a, s) => a + s.n, 0);
  const t = await topoVivo(ctx.guild, 'tribunal', {
    titulo: 'Tribunal', sub: 'Disciplina com registro, aviso por DM e suspensão que expira sozinha.',
    kpis: [
      { rotulo: 'Punições 30d', valor: total30 },
      { rotulo: 'Suspensões ativas', valor: ativas?.n ?? 0, tom: ativas?.n ? 'alerta' : null },
      { rotulo: 'Advertências 30d', valor: n('advertencia') },
      { rotulo: 'Expulsões 30d', valor: n('expulsao'), tom: n('expulsao') ? 'ruim' : null },
    ],
    ajustes: [
      { rotulo: 'Canal de registros', ok: !!cfg.canal_log_tribunal_id },
      { rotulo: 'Cargo de suspenso', ok: !!cfg.cargo_suspenso_id },
    ],
  });
  return { ...kit.msg(kit.painel('tribunal', [
    ...t.itens,
    kit.sep(),
    kit.texto([
      kit.campo('Juízes (quem pode punir)', cfg.cargo_tribunal_id ? kit.cargo(cfg.cargo_tribunal_id) : '`só a administração`'),
      kit.campo('Canal de registros', kit.canal(cfg.canal_log_tribunal_id)),
      kit.campo('Cargo de suspenso', `${kit.cargo(cfg.cargo_suspenso_id)}\n-# Aplicado na suspensão e retirado sozinho no fim do prazo.`),
    ].join('\n')),
    kit.sep(),
    kit.texto(`**Últimos 30 dias:** 💸 ${n('multa')} • ⚠️ ${n('advertencia')} • ⛓️ ${n('suspensao')} • 🚪 ${n('expulsao')}  |  🔒 **${ativas.n}** suspensões em andamento` +
      (recentes.length ? `\n-# Recentes: ${recentes.map(r => `${TIPOS[r.tipo]?.e} <@${r.user_id}>`).join('  ')}` : '') +
      '\n-# Dica: clique com o botão direito em um membro › **Apps** › Dossiê / Multar / Advertir / Suspender / Expulsar.'),
    kit.sep(),
    nav.seletorCargo('cargo_tribunal_id', 'tribunal', 'Cargo dos juízes', cfg.cargo_tribunal_id),
    nav.seletorCanal('canal_log_tribunal_id', 'tribunal', 'Canal de registros do Tribunal', cfg.canal_log_tribunal_id),
    nav.seletorCargo('cargo_suspenso_id', 'tribunal', 'Cargo aplicado ao suspenso', cfg.cargo_suspenso_id),
    nav.voltar([kit.botao({ id: 'tribunal:buscar', rotulo: 'Abrir dossiê', estilo: 'primario', emoji: { name: '🗂️' } })]),
  ]), { efemero: true }), ...t.anexo };
}

const contexto = (nome, tipo) => ({
  perm: 'tribunal', abreModal: tipo !== 'dossie',
  dados: new ContextMenuCommandBuilder().setName(nome).setType(ApplicationCommandType.User).setContexts(InteractionContextType.Guild),
  run: async (ctx) => {
    const alvo = ctx.i.targetUser;
    if (tipo === 'dossie') return ctx.responder(await dossie(ctx, alvo.id));
    const naRede = tipo === 'expulsao' && !!(await rede.participa(ctx.gid));
    return ctx.modal(modalPunicao(tipo, alvo.id, ctx.i.targetMember?.displayName || alvo.username, naRede));
  },
});

module.exports = {
  nome: 'tribunal',
  painel, dossie, cardPunicao, TIPOS,
  // o Discord aceita no máximo 5 comandos de clique-direito em membro: todos usados aqui
  comandos: [contexto('Dossiê', 'dossie'), contexto('Aplicar Multa', 'multa'), contexto('Advertir', 'advertencia'), contexto('Suspender', 'suspensao'), contexto('Expulsar', 'expulsao')],
  rotas: {
    modal: {
      perm: 'tribunal', abreModal: true,
      run: async (ctx, [tipo, uid]) => {
        const m = await dc.membro(ctx.guild, uid);
        const naRede = tipo === 'expulsao' && !!(await rede.participa(ctx.gid));
        return ctx.modal(modalPunicao(tipo, uid, m?.displayName, naRede));
      },
    },
    // botão "Abrir dossiê" dos alertas da Rede
    dossie: { perm: 'tribunal', modo: 'reply', run: async (ctx, [uid]) => ctx.responder(await dossie(ctx, uid)) },
    aplicar: {
      perm: 'tribunal', modo: 'reply',
      unico: (ctx, [tipo, uid]) => `${tipo}:${uid}:${ctx.campo('valor')}:${ctx.campo('motivo')}`,
      run: (ctx, [tipo, uid]) => aplicar(ctx, tipo, uid),
    },
    revogar: {
      perm: 'tribunal',
      run: async (ctx, [id]) => {
        const c = await db.one("UPDATE conduta SET ativa = false, encerrada_em = NOW(), revogada_por = $3 WHERE id = $1 AND guild_id = $2 AND ativa = true AND tipo = 'suspensao' RETURNING *", [+id, ctx.gid, ctx.uid]);
        if (!c) return ctx.info('Esta suspensão já terminou.');
        await encerrarSuspensao(ctx.client, c, { por: ctx.uid });
        cfgRepo.auditar(ctx.gid, ctx.uid, 'tribunal.revogar', id);
        return ctx.atualizar(await dossie(ctx, c.user_id));
      },
    },
    buscar: {
      run: (ctx) => ctx.atualizar(kit.msg(kit.painel('tribunal', [
        kit.texto('## 🗂️ Abrir dossiê\nEscolha o membro para ver ficha, horas, farm e histórico disciplinar.'),
        kit.linha(kit.menuUsuario({ id: 'tribunal:buscar_ok', placeholder: 'Membro' })),
        nav.voltarModulo('tribunal'),
      ]))),
    },
    buscar_ok: { perm: 'tribunal', run: async (ctx) => ctx.atualizar(await dossie(ctx, ctx.valores[0])) },
  },
  agendas: [{
    nome: 'fim-suspensao', cada: 2,
    run: async (client) => {
      const vencidas = await db.rows("UPDATE conduta SET ativa = false, encerrada_em = NOW() WHERE tipo = 'suspensao' AND ativa = true AND expira_em IS NOT NULL AND expira_em <= NOW() RETURNING *");
      await emLotes(vencidas.filter(c => client.guilds.cache.has(c.guild_id)), (c) => encerrarSuspensao(client, c));
    },
  }],
};
