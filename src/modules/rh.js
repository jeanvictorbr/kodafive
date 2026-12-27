// Recrutamento: ficha pelo formulário novo do Discord, aprovação em um clique, ranking de recrutadores.
const db = require('../core/db');
const { ContextMenuCommandBuilder, ApplicationCommandType, InteractionContextType } = require('discord.js');
const kit = require('../ui/kit');
const { cartaoDM } = require('../ui/dm');
const nav = require('../ui/nav');
const T = require('../ui/theme');
const cfgRepo = require('../repo/config');
const dc = require('../core/discord');
const { ts } = require('../core/time');
const rede = require('./rede');
const paineis = require('../ui/paineis');
const { topoVivo } = require('../ui/topo');

const PADRAO = {
  titulo: 'Alistamento aberto',
  desc: 'Quer fazer parte da facção? Preencha a ficha abaixo. A equipe de recrutamento analisa cada pedido e você recebe a resposta por mensagem direta.',
};

async function numeros(gid) {
  return db.one(`SELECT
      COUNT(*) FILTER (WHERE status = 'pendente')::int AS pend,
      COUNT(*) FILTER (WHERE status = 'aprovado' AND data_registro > NOW() - INTERVAL '30 days')::int AS aprov,
      COUNT(*) FILTER (WHERE status = 'reprovado' AND data_registro > NOW() - INTERVAL '30 days')::int AS reprov,
      EXTRACT(EPOCH FROM AVG(decidido_em - data_registro) FILTER (WHERE decidido_em IS NOT NULL AND data_registro > NOW() - INTERVAL '30 days'))::int AS resp
    FROM recrutamento WHERE guild_id = $1`, [gid]).catch(() => null);
}

const duracao = (s) => (s == null ? '—' : s < 3600 ? `${Math.max(1, Math.round(s / 60))} min` : s < 86400 * 2 ? `${Math.round(s / 3600)}h` : `${Math.round(s / 86400)} dias`);

async function painel(ctx) {
  const cfg = await ctx.cfg();
  const [n, top, fila] = await Promise.all([
    numeros(ctx.gid),
    db.rows('SELECT user_id, pontos FROM ranking_recrutadores WHERE guild_id = $1 ORDER BY pontos DESC LIMIT 3', [ctx.gid]),
    db.rows("SELECT user_id, nome_rp, data_registro FROM recrutamento WHERE guild_id = $1 AND status = 'pendente' ORDER BY data_registro ASC LIMIT 5", [ctx.gid]),
  ]);
  const decididas = (n?.aprov || 0) + (n?.reprov || 0);
  const t = await topoVivo(ctx.guild, 'rh', {
    titulo: 'Recrutamento',
    sub: 'Fichas chegam no canal da equipe com aprovação em um clique.',
    kpis: [
      { rotulo: 'Aguardando', valor: n ? n.pend : '—', tom: n?.pend ? 'alerta' : null },
      { rotulo: 'Aprovados 30d', valor: n ? n.aprov : '—', tom: n?.aprov ? 'ok' : null },
      { rotulo: 'Taxa de aprovação', valor: decididas ? `${Math.round((n.aprov / decididas) * 100)}%` : '—' },
      { rotulo: 'Tempo de resposta', valor: duracao(n?.resp) },
    ],
    ajustes: [
      { rotulo: 'Canal de fichas', ok: !!cfg.canal_rh_id },
      { rotulo: 'Cargo dos aprovados', ok: !!cfg.cargo_aprovado_id },
      { rotulo: 'Equipe de recrutamento', ok: !!cfg.cargo_recrutador_id },
    ],
  });
  return { ...kit.msg(kit.painel('rh', [
    ...t.itens,
    kit.sep(),
    kit.texto([
      kit.campo('Canal de fichas', kit.canal(cfg.canal_rh_id)),
      kit.campo('Cargo dos aprovados', kit.cargo(cfg.cargo_aprovado_id)),
      kit.campo('Equipe de recrutamento', kit.cargo(cfg.cargo_recrutador_id)),
      kit.campo('Apelido automático', `\`${cfg.rec_apelido_formato || '{nome} | {id}'}\``),
    ].join('\n')),
    kit.sep(),
    kit.texto(fila.length
      ? `### ${kit.selo('amarelo')} Fila de fichas\n${fila.map(f => `› <@${f.user_id}>${f.nome_rp ? ` • ${String(f.nome_rp).slice(0, 40)}` : ''} • chegou ${ts(f.data_registro, 'R')}`).join('\n')}${n?.pend > fila.length ? `\n-# e mais ${n.pend - fila.length} no canal de fichas` : ''}`
      : `### ${kit.selo('verde')} Nenhuma ficha esperando\n-# As novas aparecem aqui e no canal de fichas.`),
    top.length ? kit.texto(`-# Destaques: ${top.map((x, i) => `${kit.medalha(i)} <@${x.user_id}> (${x.pontos})`).join('  ')}`) : null,
    kit.sep(),
    nav.seletorCanal('canal_rh_id', 'rh', 'Canal onde as fichas chegam', cfg.canal_rh_id),
    nav.seletorCargo('cargo_aprovado_id', 'rh', 'Cargo entregue ao aprovado', cfg.cargo_aprovado_id),
    nav.seletorCargo('cargo_recrutador_id', 'rh', 'Cargo da equipe de recrutamento', cfg.cargo_recrutador_id),
    nav.voltar([
      kit.botao({ id: 'rh:visual', rotulo: 'Personalizar', emoji: 'editar' }),
      kit.botao({ id: 'rh:publicar', rotulo: 'Publicar painel', estilo: 'primario', emoji: 'publicar' }),
      kit.botao({ id: 'rh:ranking', rotulo: 'Ranking', emoji: 'ranking' }),
    ]),
  ]), { efemero: true }), ...t.anexo };
}

// Painel público. Com banner próprio, usa o banner; sem banner, gera o cartão de alistamento com o emblema da facção.
// semImagem: versão só com links (usada se o canal não deixa o bot anexar arquivos).
async function painelPublico(guild, cfg, naRede = false, { semImagem = false } = {}) {
  const titulo = cfg.painel_titulo || PADRAO.titulo;
  let png = null;
  if (!cfg.painel_banner && !semImagem) {
    png = await paineis.alistamento(`alist:${guild?.id}`, {
      faccao: cfg.nome_faccao && cfg.nome_faccao !== 'Nossa Facção' ? cfg.nome_faccao : guild?.name,
      iconeUrl: guild?.iconURL?.({ extension: 'png', size: 256 }) || null,
      titulo, rede: naRede, semente: guild?.id || 'rh',
    }).catch(() => null);
  }
  const msg = kit.msg(kit.painel('rh', [
    kit.galeria(png ? 'attachment://alistamento.jpg' : cfg.painel_banner || T.banner('rh')),
    png ? kit.texto(cfg.painel_desc || PADRAO.desc) : kit.texto(`# ${titulo}\n${cfg.painel_desc || PADRAO.desc}`),
    png ? null : kit.sep(),
    png ? null : kit.texto('**Como funciona**\n`1` Clique em **Iniciar alistamento** e preencha a ficha\n`2` A equipe analisa o seu pedido\n`3` Você recebe a resposta por mensagem direta'),
    kit.linha(kit.botao({ id: 'rh:abrir', rotulo: 'Iniciar alistamento', estilo: 'primario', emoji: 'rh' })),
    naRede ? kit.texto(`-# ${T.e('rede')} Facção protegida pela **Rede KodaFive**: toda ficha é conferida na lista de traidores das facções da rede.`) : null,
    kit.rodape(cfg.painel_rodape || cfg.nome_faccao),
  ]));
  return png ? { ...msg, files: [{ attachment: png, name: 'alistamento.jpg' }] } : msg;
}

// itens do formulário de ficha (grupo de caixas de seleção)
const PERFIL = [
  { valor: 'antes', rotulo: 'Já fiz parte de outra facção' },
  { valor: 'lideranca', rotulo: 'Já tive cargo de liderança' },
  { valor: 'mic', rotulo: 'Jogo com microfone' },
  { valor: 'noite', rotulo: 'Jogo mais à noite' },
];

function fichaCard(f, user, { decisao, alertaRede } = {}) {
  const r = f.respostas || {};
  const cor = f.status === 'aprovado' ? 0x10B981 : f.status === 'reprovado' ? 0xEF4444 : T.MODULOS.rh.cor;
  const selo = { pendente: '🟡 Aguardando análise', aprovado: '🟢 Aprovado', reprovado: '🔴 Reprovado' }[f.status] || f.status;
  return kit.msg(kit.painel('rh', [
    kit.secao([
      `## ${T.e('rh')} Ficha #${f.id}`,
      `${kit.membro(f.user_id)} • ${selo}\n-# Enviada ${ts(f.data_registro, 'R')}`,
    ], kit.thumb(user?.displayAvatarURL?.({ size: 256 }) || T.asset('logo/kodafive-icone.png'))),
    kit.sep(),
    kit.texto([
      kit.campo('Nome no RP', f.nome_rp || '—'),
      kit.campo('Passaporte / ID', `\`${f.passaporte}\``),
      kit.campo('Recrutado por', f.recrutador_id ? `<@${f.recrutador_id}>` : 'Ninguém indicado'),
      r.faccao_antes ? kit.campo('Já fez parte de facção', r.faccao_antes === 'sim' ? 'Sim' : 'Não') : null,
      r.perfil?.length ? kit.campo('Perfil', r.perfil.map(v => PERFIL.find(p => p.valor === v)?.rotulo).filter(Boolean).join(' • ')) : null,
      kit.campo('Experiência', f.experiencia.slice(0, 900)),
    ].filter(Boolean).join('\n')),
    alertaRede ? kit.sep() : null,
    alertaRede ? rede.blocoAlerta(alertaRede, { titulo: `🚨 Candidato registrado na Rede KodaFive • ${alertaRede.total === 1 ? '1 ocorrência' : `${alertaRede.total} ocorrências`}` }) : null,
    decisao ? kit.sep() : null,
    decisao ? kit.texto(decisao) : null,
    f.status === 'pendente' ? kit.linha(
      kit.botao({ id: `rh:aprovar:${f.id}`, rotulo: 'Aprovar', estilo: 'sucesso', emoji: 'ok' }),
      kit.botao({ id: `rh:reprovar:${f.id}`, rotulo: 'Reprovar', estilo: 'perigo', emoji: 'erro' }),
    ) : null,
  ], { cor: alertaRede && f.status === 'pendente' ? 0xD946EF : cor }), { mencoes: { parse: [] } });
}

const formatarApelido = (formato, nome, id) =>
  (formato || '{nome} | {id}').replace('{nome}', nome || '').replace('{id}', id || '').trim().slice(0, 32);

async function aprovar(ctx, id) {
  const f = await db.one("UPDATE recrutamento SET status = 'aprovado', decidido_por = $3, decidido_em = NOW() WHERE id = $1 AND guild_id = $2 AND status = 'pendente' RETURNING *", [id, ctx.gid, ctx.uid]);
  if (!f) return ctx.erro('Esta ficha já foi analisada por outra pessoa.');
  const cfg = await ctx.cfg();
  const m = await dc.membro(ctx.guild, f.user_id);
  const avisos = [];
  if (m) {
    if (cfg.cargo_aprovado_id) await m.roles.add(cfg.cargo_aprovado_id, `Aprovado por ${ctx.i.user.tag}`).catch(() => avisos.push('não consegui entregar o cargo (verifique a posição do cargo do bot)'));
    await m.setNickname(formatarApelido(cfg.rec_apelido_formato, f.nome_rp, f.passaporte)).catch(() => avisos.push('não consegui alterar o apelido'));
    dc.dm(m.user, cartaoDM({ modulo: 'rh', emoji: '✅', titulo: 'Ficha aprovada', guild: ctx.guild, faccao: cfg.nome_faccao || ctx.guild.name, cor: 0x10B981,
      texto: 'Sua ficha foi aprovada. Bem-vindo à facção!\nSeu acesso já está liberado no servidor.' }));
  } else avisos.push('o candidato não está mais no servidor');
  if (f.recrutador_id) await db.query('INSERT INTO ranking_recrutadores (guild_id, user_id, pontos) VALUES ($1,$2,1) ON CONFLICT (guild_id, user_id) DO UPDATE SET pontos = ranking_recrutadores.pontos + 1', [ctx.gid, f.recrutador_id]);
  cfgRepo.auditar(ctx.gid, ctx.uid, 'rh.aprovar', f.user_id);
  await ctx.atualizar(fichaCard(f, m?.user, { alertaRede: await rede.alertaPara(ctx.gid, f.user_id), decisao: `✅ Aprovado por <@${ctx.uid}> ${ts(new Date(), 'R')}${avisos.length ? `\n-# ⚠️ ${avisos.join(' • ')}` : ''}` }));
}

async function reprovar(ctx, id, motivo) {
  const f = await db.one("UPDATE recrutamento SET status = 'reprovado', decidido_por = $3, decidido_em = NOW(), motivo_decisao = $4 WHERE id = $1 AND guild_id = $2 AND status = 'pendente' RETURNING *", [id, ctx.gid, ctx.uid, motivo]);
  if (!f) return ctx.erro('Esta ficha já foi analisada por outra pessoa.');
  const cfg = await ctx.cfg();
  const m = await dc.membro(ctx.guild, f.user_id);
  if (m) dc.dm(m.user, cartaoDM({ modulo: 'rh', emoji: '📋', titulo: 'Ficha não aprovada', guild: ctx.guild, faccao: cfg.nome_faccao || ctx.guild.name, cor: 0xEF4444,
      texto: `Sua ficha foi analisada e, desta vez, não foi aprovada.${motivo ? `\n**Motivo informado:** ${motivo}` : ''}\nVocê pode enviar uma nova ficha mais tarde.` }));
  cfgRepo.auditar(ctx.gid, ctx.uid, 'rh.reprovar', f.user_id);
  await ctx.atualizar(fichaCard(f, m?.user, { alertaRede: await rede.alertaPara(ctx.gid, f.user_id), decisao: `⛔ Reprovado por <@${ctx.uid}> ${ts(new Date(), 'R')}${motivo ? `\n**Motivo:** ${motivo}` : ''}` }));
}

const modalReprovar = (id) => kit.modal({ id: `rh:reprovar_ok:${id}`, titulo: 'Reprovar ficha', campos: [
  kit.campoTexto({ id: 'motivo', rotulo: 'Motivo (vai para o candidato)', longo: true, obrigatorio: false, max: 500 }),
] });

// Publica o painel de alistamento num canal (botão "Publicar" e Arquiteto). Devolve a mensagem ou null.
async function publicarEm(guild, canalId) {
  const cfg = await cfgRepo.obter(guild.id);
  const naRede = !!(await rede.participa(guild.id));
  const pub = await painelPublico(guild, cfg, naRede);
  let m = await dc.enviar(guild.client, canalId, pub);
  // sem permissão de anexar arquivos: publica a versão sem imagem gerada em vez de falhar
  if (!m && pub.files) m = await dc.enviar(guild.client, canalId, await painelPublico(guild, cfg, naRede, { semImagem: true }));
  return m;
}

module.exports = {
  nome: 'rh',
  painel, painelPublico, fichaCard, publicarEm,
  // clique direito no membro: a ficha mais recente dele (aprovada, reprovada ou pendente)
  comandos: [{
    perm: 'rh',
    dados: new ContextMenuCommandBuilder().setName('Ver ficha').setType(ApplicationCommandType.User).setContexts(InteractionContextType.Guild),
    run: async (ctx) => {
      const alvo = ctx.i.targetUser;
      const f = await db.one('SELECT * FROM recrutamento WHERE guild_id = $1 AND user_id = $2 ORDER BY id DESC LIMIT 1', [ctx.gid, alvo.id]);
      if (!f) return ctx.info(`${alvo.username} ainda não enviou ficha de recrutamento.`);
      return ctx.responder(fichaCard(f, alvo));
    },
  }],
  legado: [
    [/^btn_abrir_modal_novato$/, 'rh:abrir'],
    [/^btn_aprovar_(\d+)$/, (m) => `rh:aprovar_u:${m[1]}`],
    [/^btn_reprovar_(\d+)$/, (m) => `rh:reprovar_u:${m[1]}`],
  ],
  rotas: {
    abrir: {
      perm: 'publico', abreModal: true,
      run: async (ctx) => {
        const cfg = await ctx.cfg();
        if (!cfg.canal_rh_id) return ctx.erro('O recrutamento ainda não foi configurado pela administração.');
        if (cfg.cargo_aprovado_id && ctx.membro?.roles?.cache?.has(cfg.cargo_aprovado_id)) return ctx.info('Você já faz parte da facção.');
        return ctx.modal(kit.modal({ id: 'rh:enviar', titulo: `Ficha • ${(cfg.nome_faccao || 'Alistamento').slice(0, 30)}`, campos: [
          kit.campoTexto({ id: 'nome', rotulo: 'Nome do personagem', max: 40, placeholder: 'Ex.: Tony Mendes' }),
          kit.campoTexto({ id: 'passaporte', rotulo: 'Passaporte / ID na cidade', max: 20, placeholder: 'Ex.: 4521' }),
          kit.campoTexto({ id: 'exp', rotulo: 'Sua experiência no RP', longo: true, min: 10, max: 900, placeholder: 'Conte em poucas linhas onde já jogou e o que sabe fazer.' }),
          kit.campoUsuario({ id: 'recrutador', rotulo: 'Quem te recrutou?', descricao: 'Opcional. Escolha quem te indicou.', obrigatorio: false }),
          kit.campoMarcar({ id: 'perfil', rotulo: 'Marque o que combina com você', descricao: 'Opcional.', opcoes: PERFIL }),
        ] }));
      },
    },
    enviar: {
      perm: 'publico',
      run: async (ctx) => {
        const cfg = await ctx.cfg();
        const ja = await db.one("SELECT id FROM recrutamento WHERE guild_id = $1 AND user_id = $2 AND status = 'pendente'", [ctx.gid, ctx.uid]);
        if (ja) return ctx.info(`Você já tem uma ficha em análise (#${ja.id}). Aguarde a resposta da equipe.`);
        const rec = ctx.usuarioCampo('recrutador');
        const perfil = ctx.marcados('perfil').filter(v => PERFIL.some(p => p.valor === v));
        const f = await db.one(`INSERT INTO recrutamento (guild_id, user_id, passaporte, experiencia, nome_rp, recrutador_id, status, respostas)
          VALUES ($1,$2,$3,$4,$5,$6,'pendente',$7) RETURNING *`,
        [ctx.gid, ctx.uid, ctx.campo('passaporte'), ctx.campo('exp'), ctx.campo('nome'), rec && rec.id !== ctx.uid && !rec.bot ? rec.id : null, JSON.stringify({ faccao_antes: perfil.includes('antes') ? 'sim' : 'nao', perfil })]);
        const enviada = await dc.enviar(ctx.client, cfg.canal_rh_id, fichaCard(f, ctx.i.user, { alertaRede: await rede.alertaPara(ctx.gid, ctx.uid) }));
        if (!enviada) {
          await db.query('DELETE FROM recrutamento WHERE id = $1', [f.id]);
          return ctx.erro('Não consegui entregar sua ficha à equipe. Avise a administração: o canal de fichas está sem permissão para o bot.');
        }
        await db.query('UPDATE recrutamento SET mensagem_id = $2 WHERE id = $1', [f.id, enviada.id]);
        return ctx.ok('Sua ficha foi entregue à equipe de recrutamento. A resposta chega por mensagem direta, então mantenha a DM aberta.', { titulo: `Ficha #${f.id} enviada` });
      },
    },
    aprovar: { perm: 'rh', run: (ctx, [id]) => aprovar(ctx, +id) },
    reprovar: { perm: 'rh', abreModal: true, run: (ctx, [id]) => ctx.modal(modalReprovar(id)) },
    reprovar_ok: { perm: 'rh', run: (ctx, [id]) => reprovar(ctx, +id, ctx.campo('motivo')) },
    // botões de fichas da versão anterior
    aprovar_u: {
      perm: 'rh',
      run: async (ctx, [uid]) => {
        const f = await db.one("SELECT id FROM recrutamento WHERE guild_id = $1 AND user_id = $2 AND status = 'pendente' ORDER BY id DESC LIMIT 1", [ctx.gid, uid]);
        return f ? aprovar(ctx, f.id) : ctx.erro('Esta ficha já foi analisada.');
      },
    },
    reprovar_u: {
      perm: 'rh', abreModal: true,
      run: async (ctx, [uid]) => {
        const f = await db.one("SELECT id FROM recrutamento WHERE guild_id = $1 AND user_id = $2 AND status = 'pendente' ORDER BY id DESC LIMIT 1", [ctx.gid, uid]);
        return f ? ctx.modal(modalReprovar(f.id)) : ctx.erro('Esta ficha já foi analisada.');
      },
    },
    ranking: {
      perm: 'admin',
      run: async (ctx) => {
        const top = await db.rows('SELECT user_id, pontos FROM ranking_recrutadores WHERE guild_id = $1 ORDER BY pontos DESC LIMIT 15', [ctx.gid]);
        return ctx.atualizar(kit.msg(kit.painel('rh', [
          kit.texto(`## ${T.e('ranking')} Ranking de recrutadores`),
          kit.sep(),
          kit.texto(top.length ? top.map((t, i) => `${kit.medalha(i)} <@${t.user_id}> — **${t.pontos}** aprovados`).join('\n') : 'Ninguém pontuou ainda. Cada ficha aprovada com indicação soma 1 ponto ao recrutador.'),
          kit.sep(),
          kit.linha(kit.botao({ id: 'qg:abrir:rh', rotulo: 'Voltar', emoji: 'voltar' })),
        ])));
      },
    },
    visual: {
      abreModal: true,
      run: async (ctx) => {
        const c = await ctx.cfg();
        return ctx.modal(kit.modal({ id: 'rh:visual_ok', titulo: 'Painel de alistamento', campos: [
          kit.campoTexto({ id: 'titulo', rotulo: 'Título', max: 80, obrigatorio: false, valor: c.painel_titulo, placeholder: PADRAO.titulo }),
          kit.campoTexto({ id: 'desc', rotulo: 'Texto de apresentação', longo: true, max: 1500, obrigatorio: false, valor: c.painel_desc, placeholder: 'Deixe vazio para usar o texto padrão.' }),
          kit.campoTexto({ id: 'banner', rotulo: 'Link da imagem do banner', max: 250, obrigatorio: false, valor: c.painel_banner, placeholder: 'https://… (vazio = banner KodaFive)' }),
          kit.campoTexto({ id: 'formato', rotulo: 'Formato do apelido', max: 40, obrigatorio: false, valor: c.rec_apelido_formato, descricao: 'Use {nome} e {id}. Ex.: {nome} | {id}' }),
        ] }));
      },
    },
    visual_ok: {
      run: async (ctx) => {
        const banner = ctx.campo('banner');
        if (banner && !/^https?:\/\/\S+$/i.test(banner)) return ctx.erro('O link do banner precisa começar com https://');
        await cfgRepo.salvar(ctx.gid, { painel_titulo: ctx.campo('titulo') || null, painel_desc: ctx.campo('desc') || null, painel_banner: banner || null, rec_apelido_formato: ctx.campo('formato') || '{nome} | {id}' });
        return ctx.atualizar(await painel(ctx));
      },
    },
    publicar: {
      run: (ctx) => ctx.atualizar(kit.msg(kit.painel('rh', [
        kit.texto(`## ${T.e('publicar')} Publicar painel de alistamento\nEscolha o canal onde os candidatos vão clicar para preencher a ficha.`),
        kit.linha(kit.menuCanal({ id: 'rh:publicar_ok', placeholder: 'Canal público do alistamento' })),
        kit.linha(kit.botao({ id: 'qg:abrir:rh', rotulo: 'Voltar', emoji: 'voltar' })),
      ]))),
    },
    publicar_ok: {
      unico: (ctx) => ctx.valores[0],
      run: async (ctx) => {
        await ctx.adiar();
        const falta = ctx.faltaNoCanal(ctx.valores[0]); if (falta) return ctx.erro(falta, { titulo: 'O bot não consegue publicar aí' });
        const m = await publicarEm(ctx.guild, ctx.valores[0]);
        if (!m) return ctx.erro('Não consegui publicar nesse canal. Confira se o bot tem as permissões **Ver canal**, **Enviar mensagens** e **Anexar arquivos** nele.');
        ctx.feito(`Painel publicado em <#${ctx.valores[0]}>.`);
        await ctx.atualizar(await painel(ctx));
        return ctx.ok(`Painel publicado em <#${ctx.valores[0]}>.`);
      },
    },
  },
};
