// Metas de farm: entrega com print direto no formulário, vitrine ao vivo, reset automático em dia e hora fixos.
const db = require('../core/db');
const kit = require('../ui/kit');
const { cartaoLog, avatarDe } = require('../ui/logcard');
const nav = require('../ui/nav');
const T = require('../ui/theme');
const cfgRepo = require('../repo/config');
const xp = require('../repo/xp');
const dc = require('../core/discord');
const { ts } = require('../core/time');
const { emLotes } = require('../core/scheduler');
const paineis = require('../ui/paineis');
const { topoVivo } = require('../ui/topo');
const L = require('../core/log').log('farm');

const CICLOS = { diario: 'Diário', semanal: 'Semanal', quinzenal: 'Quinzenal', mensal: 'Mensal' };
const DIAS = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];

const metas = (gid) => db.rows('SELECT * FROM meta_farm_config WHERE guild_id = $1 ORDER BY id LIMIT 25', [gid]);

// Progresso do ciclo: total por meta e quanto cada membro entregou
async function progressoCiclo(gid, cfg) {
  return db.rows(`SELECT m.id, m.item_nome, m.meta_quantidade,
      COALESCE(SUM(e.quantidade), 0)::int AS total,
      COUNT(DISTINCT e.user_id)::int AS membros
    FROM meta_farm_config m
    LEFT JOIN entregas_farm e ON e.meta_id = m.id AND e.status = 'validado' AND e.data_registro >= $2
    WHERE m.guild_id = $1 GROUP BY m.id ORDER BY m.id LIMIT 25`, [gid, cfg.farm_ciclo_inicio || new Date(0)]);
}
async function doMembro(gid, uid, cfg) {
  return db.rows(`SELECT m.id, m.item_nome, m.meta_quantidade, COALESCE(SUM(e.quantidade), 0)::int AS meu
    FROM meta_farm_config m
    LEFT JOIN entregas_farm e ON e.meta_id = m.id AND e.user_id = $2 AND e.status = 'validado' AND e.data_registro >= $3
    WHERE m.guild_id = $1 GROUP BY m.id ORDER BY m.id LIMIT 25`, [gid, uid, cfg.farm_ciclo_inicio || new Date(0)]);
}
async function topCiclo(gid, cfg, limite = 10) {
  return db.rows(`SELECT user_id, SUM(quantidade)::int AS total, COUNT(*)::int AS entregas FROM entregas_farm
    WHERE guild_id = $1 AND status = 'validado' AND data_registro >= $2 GROUP BY user_id ORDER BY total DESC LIMIT $3`,
  [gid, cfg.farm_ciclo_inicio || new Date(0), limite]);
}

function proximoReset(cfg) {
  const hora = String(cfg.farm_reset_hora ?? 0).padStart(2, '0');
  if (cfg.ciclo_farm === 'diario') return `todo dia às **${hora}h**`;
  if (cfg.ciclo_farm === 'mensal') return `todo dia **${cfg.farm_reset_dia || 1}** às **${hora}h**`;
  return `${cfg.ciclo_farm === 'quinzenal' ? 'a cada 2 semanas, ' : 'toda '}**${DIAS[cfg.farm_reset_dia ?? 1]}** às **${hora}h**`;
}

async function painel(ctx) {
  const cfg = await ctx.cfg();
  const prog = await progressoCiclo(ctx.gid, cfg);
  const individual = (cfg.farm_modo || 'individual') === 'individual';
  const [top, ent] = await Promise.all([
    topCiclo(ctx.gid, cfg, 1),
    db.one(`SELECT COUNT(*) FILTER (WHERE status = 'validado')::int AS ok, COUNT(DISTINCT user_id) FILTER (WHERE status = 'validado')::int AS gente
            FROM entregas_farm WHERE guild_id = $1 AND data_registro >= $2`, [ctx.gid, cfg.farm_ciclo_inicio || new Date(0)]).catch(() => null),
  ]);
  const coletivo = prog.length ? Math.round(prog.reduce((s2, m) => s2 + Math.min(1, m.total / Math.max(1, m.meta_quantidade)), 0) / prog.length * 100) : null;
  const t = await topoVivo(ctx.guild, 'farm', {
    titulo: 'Metas de Farm',
    sub: 'Entrega com print no próprio formulário e vitrine que se atualiza sozinha.',
    kpis: [
      { rotulo: 'Metas ativas', valor: prog.length },
      { rotulo: 'Entregas no ciclo', valor: ent ? kit.num(ent.ok) : '—' },
      individual ? { rotulo: 'Membros entregando', valor: ent ? ent.gente : '—', tom: ent?.gente ? 'ok' : null }
        : { rotulo: 'Meta coletiva', valor: coletivo == null ? '—' : `${coletivo}%`, tom: coletivo >= 100 ? 'ok' : null },
      { rotulo: 'Destaque', valor: top[0] ? kit.num(top[0].total) : '—' },
    ],
    ajustes: [
      { rotulo: 'Pelo menos uma meta', ok: prog.length > 0 },
      { rotulo: 'Canal de registro das entregas', ok: !!cfg.canal_log_farm_id },
      { rotulo: 'Vitrine publicada', ok: !!cfg.canal_vitrine_farm },
    ],
  });
  return { ...kit.msg(kit.painel('farm', [
    ...t.itens,
    kit.sep(),
    kit.texto([
      kit.campo('Modo da meta', individual ? '👤 **Individual** — cada membro precisa bater a própria meta' : '👥 **Coletiva** — a facção soma junto'),
      kit.campo('Ciclo', `${CICLOS[cfg.ciclo_farm] || 'Semanal'} • reinicia ${proximoReset(cfg)} (Brasília)\n-# Ciclo atual desde ${ts(cfg.farm_ciclo_inicio || new Date(), 'f')}`),
      kit.campo('Registro de entregas', kit.canal(cfg.canal_log_farm_id)),
      kit.campo('Print obrigatório', cfg.farm_exigir_print === false ? 'Não' : 'Sim'),
    ].join('\n')),
    kit.sep(),
    kit.texto(prog.length ? `### Metas do ciclo\n${prog.map(m => `**${m.item_nome}** • meta ${kit.num(m.meta_quantidade)}${individual ? ' por membro' : ''}\n${individual ? `-# ${kit.num(m.total)} entregues por ${m.membros} membros` : kit.barraViva(m.total / Math.max(1, m.meta_quantidade), { cor: m.total >= m.meta_quantidade ? 'g' : 'v' })}`).join('\n')}` : `### Metas do ciclo\n${kit.selo('vermelho')} Nenhuma meta criada. Comece em **Nova meta**.`),
    kit.sep(),
    kit.linha(kit.menu({ id: 'farm:ajuste', placeholder: 'Ajustar regras…', opcoes: [
      { rotulo: 'Modo individual', valor: 'modo:individual', emoji: { name: '👤' }, padrao: individual },
      { rotulo: 'Modo coletivo', valor: 'modo:coletiva', emoji: { name: '👥' }, padrao: !individual },
      { rotulo: 'Ciclo diário', valor: 'ciclo:diario', emoji: { name: '📅' } },
      { rotulo: 'Ciclo semanal', valor: 'ciclo:semanal', emoji: { name: '📅' } },
      { rotulo: 'Ciclo quinzenal', valor: 'ciclo:quinzenal', emoji: { name: '📅' } },
      { rotulo: 'Ciclo mensal', valor: 'ciclo:mensal', emoji: { name: '📅' } },
      { rotulo: cfg.farm_exigir_print === false ? 'Exigir print na entrega' : 'Não exigir print', valor: 'print', emoji: { name: '🖼️' } },
      { rotulo: 'Dia e hora do reset', valor: 'reset', emoji: 'relogio' },
    ] })),
    nav.seletorCanal('canal_log_farm_id', 'farm', 'Canal de registro das entregas', cfg.canal_log_farm_id),
    kit.linha(
      kit.botao({ id: 'farm:nova', rotulo: 'Nova meta', estilo: 'sucesso', emoji: 'adicionar' }),
      kit.botao({ id: 'farm:remover', rotulo: 'Remover meta', emoji: 'remover', desativado: !prog.length }),
      kit.botao({ id: 'farm:ranking', rotulo: 'Ranking', emoji: 'ranking' }),
      kit.botao({ id: 'farm:resetar', rotulo: 'Reiniciar ciclo', estilo: 'perigo', emoji: 'atualizar' }),
    ),
    nav.voltar([kit.botao({ id: 'farm:publicar', rotulo: 'Publicar vitrine', estilo: 'primario', emoji: 'publicar' })]),
  ]), { efemero: true }), ...t.anexo };
}

const resetCurto = (cfg) => proximoReset(cfg).replace(/\*\*/g, '');
const nomeFaccao = (guild, cfg) => (cfg.nome_faccao && cfg.nome_faccao !== 'Nossa Facção' ? cfg.nome_faccao : guild?.name || 'Facção');

// Vitrine pública: imagem com as metas e o pódio do ciclo; se a imagem não sair, o mesmo conteúdo em texto.
async function vitrine(gid, cfg, guild = null) {
  const [prog, top] = await Promise.all([progressoCiclo(gid, cfg), topCiclo(gid, cfg, 5)]);
  const individual = (cfg.farm_modo || 'individual') === 'individual';
  let png = null;
  if (guild) {
    try {
      const pessoas = await Promise.all(top.slice(0, 3).map(async (t) => {
        const m = await dc.membro(guild, t.user_id);
        return { nome: m?.displayName || m?.user?.username || 'Membro', total: t.total, avatarUrl: m?.user?.displayAvatarURL?.({ extension: 'png', size: 128 }) || null };
      }));
      png = await paineis.farm(`farm:${gid}`, {
        faccao: nomeFaccao(guild, cfg), individual, ciclo: CICLOS[cfg.ciclo_farm] || 'Semanal', reinicia: resetCurto(cfg),
        metas: prog.slice(0, 6).map(m => ({ nome: m.item_nome, total: m.total, meta: m.meta_quantidade, membros: m.membros })),
        top: pessoas, semente: gid,
      });
    } catch (e) { L.debug('vitrine sem imagem', e?.message); png = null; }
  }
  const resto = prog.length > 6 ? prog.slice(6) : [];
  const linhasMeta = (lista) => lista.map(m => `**${m.item_nome}** — ${individual ? `meta de ${kit.num(m.meta_quantidade)} por membro` : `${kit.num(m.total)} / ${kit.num(m.meta_quantidade)}`}\n${individual ? `-# ${m.membros} membros já entregaram` : kit.barraViva(m.total / Math.max(1, m.meta_quantidade), { cor: m.total >= m.meta_quantidade ? 'g' : 'v' })}`).join('\n');
  const comoFunciona = `${individual ? 'Cada membro tem a **própria meta** no ciclo.' : 'Meta **coletiva**: toda entrega soma para a facção.'} Entregue pelo botão abaixo com o print do inventário.`;
  const msg = kit.msg(kit.painel('farm', png ? [
    kit.galeria('attachment://farm.jpg'),
    kit.texto(`${comoFunciona}${top.length ? `\n-# 🥇 Destaque do ciclo: <@${top[0].user_id}> (${kit.num(top[0].total)} itens)` : ''}`),
    resto.length ? kit.texto(linhasMeta(resto)) : null,
    kit.sep(),
    botoesVitrine(),
    kit.rodape(`${nomeFaccao(guild, cfg)} • atualiza sozinha a cada entrega`),
  ] : [
    kit.galeria(T.banner('farm')),
    kit.texto(`# ${T.e('farm')} Metas de Farm\n${comoFunciona}\n-# Ciclo ${(CICLOS[cfg.ciclo_farm] || 'Semanal').toLowerCase()} • reinicia ${proximoReset(cfg)}`),
    kit.sep(),
    kit.texto(prog.length ? linhasMeta(prog) : '-# Nenhuma meta ativa.'),
    top.length ? kit.sep() : null,
    top.length ? kit.texto(`### Destaques do ciclo\n${top.map((t, i) => `${kit.medalha(i)} <@${t.user_id}> • ${kit.num(t.total)} itens`).join('\n')}`) : null,
    kit.sep(),
    botoesVitrine(),
    kit.rodape(cfg.nome_faccao),
  ]));
  return png ? { ...msg, files: [{ attachment: png, name: 'farm.jpg' }] } : msg;
}

const botoesVitrine = () => kit.linha(
  kit.botao({ id: 'farm:entregar', rotulo: 'Registrar entrega', estilo: 'sucesso', emoji: 'farm' }),
  kit.botao({ id: 'farm:meu', rotulo: 'Meu progresso', emoji: 'alvo' }),
);

// Atualiza a vitrine no máximo a cada 5 s por servidor; com a fila de imagens cheia, espera um pouco antes
const pendentes = new Map();
function atualizarVitrine(client, gid, tentativa = 0) {
  if (pendentes.has(gid)) return;
  pendentes.set(gid, setTimeout(async () => {
    pendentes.delete(gid);
    if (paineis.ocupado() && tentativa < 3) return atualizarVitrine(client, gid, tentativa + 1);
    try {
      const cfg = await cfgRepo.obter(gid);
      if (!cfg.canal_vitrine_farm) return;
      const guild = client.guilds.cache.get(gid) || null;
      const m = await dc.publicarOuEditar(client, cfg.canal_vitrine_farm, cfg.msg_vitrine_farm, await vitrine(gid, cfg, guild));
      if (m && m.id !== cfg.msg_vitrine_farm) await cfgRepo.salvar(gid, { msg_vitrine_farm: m.id });
    } catch (e) { L.warn(`vitrine de ${gid} não atualizou`, e?.message || e); }
  }, 5000 + tentativa * 10_000));
}

async function reiniciar(client, gid, por) {
  const cfg = await cfgRepo.obter(gid);
  const [prog, top] = await Promise.all([progressoCiclo(gid, cfg), topCiclo(gid, cfg, 10)]);
  await cfgRepo.salvar(gid, { farm_ciclo_inicio: new Date() });
  if (cfg.canal_log_farm_id) {
    const individual = (cfg.farm_modo || 'individual') === 'individual';
    dc.enviar(client, cfg.canal_log_farm_id, cartaoLog({ modulo: 'farm', emoji: T.e('farm'), titulo: 'Fechamento do ciclo',
      linhas: [por ? `**Reiniciado por:** <@${por}>` : '**Reinício automático**'],
      lista: [
        prog.map(m => `**${m.item_nome}** — ${individual ? `${kit.num(m.total)} entregues por ${m.membros} membros` : `${kit.num(m.total)}/${kit.num(m.meta_quantidade)} ${m.total >= m.meta_quantidade ? '✅' : '❌'}`}`).join('\n') || 'Sem metas.',
        top.length ? `### Quem mais entregou\n${top.map((t, i) => `${kit.medalha(i)} <@${t.user_id}> • ${kit.num(t.total)}`).join('\n')}` : null,
      ].filter(Boolean).join('\n\n') }));
  }
  atualizarVitrine(client, gid);
}

// Publica a vitrine do farm num canal e guarda onde está (botão "Publicar" e Arquiteto)
async function publicarEm(guild, canalId) {
  const cfg = await cfgRepo.obter(guild.id);
  const pub = await vitrine(guild.id, cfg, guild);
  let m = await dc.enviar(guild.client, canalId, pub);
  // canal sem permissão de anexar arquivos: publica em texto em vez de falhar
  if (!m && pub.files) m = await dc.enviar(guild.client, canalId, await vitrine(guild.id, cfg));
  if (m) await cfgRepo.salvar(guild.id, { canal_vitrine_farm: m.channelId, msg_vitrine_farm: m.id });
  return m;
}

module.exports = {
  nome: 'farm',
  painel, vitrine, progressoCiclo, topCiclo, reiniciar, publicarEm, atualizarVitrine,
  legado: [
    [/^btn_abrir_modal_entrega$/, 'farm:entregar'],
    [/^btn_ver_progresso_farm$/, 'farm:meu'],
  ],
  rotas: {
    entregar: {
      perm: 'publico', abreModal: true,
      run: async (ctx) => {
        const [cfg, lista] = await Promise.all([ctx.cfg(), metas(ctx.gid)]);
        if (!lista.length) return ctx.info('Não há metas de farm ativas no momento.');
        return ctx.modal(kit.modal({ id: 'farm:enviar', titulo: 'Registrar entrega', campos: [
          kit.campoLista({ id: 'meta', rotulo: 'Item entregue', opcoes: lista.map(m => ({ rotulo: m.item_nome, valor: String(m.id), descricao: `Meta: ${kit.num(m.meta_quantidade)}` })) }),
          kit.campoTexto({ id: 'qtd', rotulo: 'Quantidade', max: 7, placeholder: 'Ex.: 150' }),
          kit.campoArquivo({ id: 'print', rotulo: 'Print do inventário', descricao: 'Imagem mostrando os itens entregues.', obrigatorio: cfg.farm_exigir_print !== false, tipos: 'image' }),
        ] }));
      },
    },
    enviar: {
      perm: 'publico', modo: 'reply',
      unico: (ctx) => `${ctx.lista('meta')[0]}:${ctx.campo('qtd').replace(/\D/g, '')}`,
      run: async (ctx) => {
        const cfg = await ctx.cfg();
        const metaId = +ctx.lista('meta')[0];
        const qtd = parseInt(ctx.campo('qtd').replace(/\D/g, ''), 10);
        if (!qtd || qtd <= 0 || qtd > 1_000_000) return ctx.erro('Informe uma quantidade válida (somente números).');
        const meta = await db.one('SELECT * FROM meta_farm_config WHERE id = $1 AND guild_id = $2', [metaId, ctx.gid]);
        if (!meta) return ctx.erro('Esta meta não existe mais.');
        const arq = ctx.arquivos('print')[0];
        if (arq && !(arq.contentType || '').startsWith('image/')) return ctx.erro('O comprovante precisa ser uma imagem.');
        if (!arq && cfg.farm_exigir_print !== false) return ctx.erro('Anexe o print do inventário.');
        await ctx.adiar('reply');

        const antes = await doMembro(ctx.gid, ctx.uid, cfg).then(r => r.find(m => m.id === metaId)?.meu || 0);
        const totalAntes = (await progressoCiclo(ctx.gid, cfg)).find(m => m.id === metaId)?.total || 0;
        const e = await db.one("INSERT INTO entregas_farm (guild_id, user_id, meta_id, quantidade, comprovante_url, status) VALUES ($1,$2,$3,$4,$5,'validado') RETURNING id",
          [ctx.gid, ctx.uid, metaId, qtd, arq?.url || null]);
        ctx.feito(`Entrega #${e.id} registrada: **${kit.num(qtd)}x ${meta.item_nome}**.`);
        const ganho = await xp.somar(ctx.gid, ctx.uid, Math.min(25, 3 + Math.floor(qtd / 50)));

        const individual = (cfg.farm_modo || 'individual') === 'individual';
        const meu = antes + qtd, total = totalAntes + qtd;
        const bateuAgora = individual ? antes < meta.meta_quantidade && meu >= meta.meta_quantidade : totalAntes < meta.meta_quantidade && total >= meta.meta_quantidade;

        if (cfg.canal_log_farm_id) {
          const nome = arq ? `entrega-${e.id}.${(arq.name || 'png').split('.').pop()}` : null;
          const log = await dc.enviar(ctx.client, cfg.canal_log_farm_id, {
            ...kit.msg(kit.painel('farm', [
              kit.secao([`### ${T.e('farm')} Entrega #${e.id}`, `<@${ctx.uid}> entregou **${kit.num(qtd)}x ${meta.item_nome}**\n-# ${individual ? `Progresso do membro: ${kit.num(meu)}/${kit.num(meta.meta_quantidade)}` : `Total da facção: ${kit.num(total)}/${kit.num(meta.meta_quantidade)}`}`],
                kit.thumb(ctx.i.user.displayAvatarURL({ size: 128 }))),
              nome ? kit.galeria(`attachment://${nome}`) : kit.texto('-# Entrega sem print.'),
              bateuAgora ? kit.texto(individual ? `🎯 <@${ctx.uid}> **bateu a meta de ${meta.item_nome}!**` : `🎯 **A facção bateu a meta de ${meta.item_nome}!**`) : null,
              kit.linha(kit.botao({ id: `farm:invalidar:${e.id}`, rotulo: 'Invalidar entrega', estilo: 'perigo', emoji: 'erro' })),
            ])),
            files: nome ? [{ attachment: arq.url, name: nome }] : [],
          });
          const url = log?.attachments?.first()?.url;
          if (url) db.query('UPDATE entregas_farm SET comprovante_url = $2 WHERE id = $1', [e.id, url]).catch(() => {});
        }
        atualizarVitrine(ctx.client, ctx.gid);
        return ctx.responder(kit.msg(kit.painel('farm', [
          kit.texto(`## ✅ Entrega registrada\n**${kit.num(qtd)}x ${meta.item_nome}**${ganho.subiu ? `\n🏅 Você subiu para o nível **${ganho.nivel}** (${xp.patente(ganho.nivel)})!` : ''}`),
          kit.texto(individual ? `Seu progresso: ${kit.barraViva(meu / Math.max(1, meta.meta_quantidade))}\n-# ${kit.num(meu)} de ${kit.num(meta.meta_quantidade)}` : `Meta da facção: ${kit.barraViva(total / Math.max(1, meta.meta_quantidade))}`),
          bateuAgora ? kit.texto('🎯 **Meta batida!** Excelente trabalho.') : null,
        ]), { efemero: true }));
      },
    },
    meu: {
      perm: 'publico', modo: 'reply',
      run: async (ctx) => {
        const cfg = await ctx.cfg();
        const [lista, prog] = await Promise.all([doMembro(ctx.gid, ctx.uid, cfg), progressoCiclo(ctx.gid, cfg)]);
        if (!lista.length) return ctx.info('Não há metas de farm ativas no momento.');
        const individual = (cfg.farm_modo || 'individual') === 'individual';
        const linhas = lista.map(m => {
          const tot = prog.find(p => p.id === m.id)?.total || 0;
          return individual
            ? `**${m.item_nome}** ${m.meu >= m.meta_quantidade ? '✅' : ''}\n${kit.barraViva(m.meu / Math.max(1, m.meta_quantidade), { cor: m.meu >= m.meta_quantidade ? 'g' : 'v' })}\n-# ${kit.num(m.meu)} de ${kit.num(m.meta_quantidade)}`
            : `**${m.item_nome}**\n${kit.barraViva(tot / Math.max(1, m.meta_quantidade))}\n-# Facção: ${kit.num(tot)}/${kit.num(m.meta_quantidade)} • sua parte: ${kit.num(m.meu)}`;
        });
        return ctx.responder(kit.msg(kit.painel('farm', [
          kit.secao([`## ${T.e('alvo')} Meu progresso`, `-# Ciclo desde ${ts(cfg.farm_ciclo_inicio || new Date(), 'D')} • reinicia ${proximoReset(cfg)}`], kit.thumb(ctx.i.user.displayAvatarURL({ size: 128 }))),
          kit.sep(),
          kit.texto(linhas.join('\n')),
        ]), { efemero: true }));
      },
    },
    invalidar: {
      perm: 'admin',
      run: async (ctx, [id]) => {
        const e = await db.one("UPDATE entregas_farm SET status = 'recusado', validado_por = $3 WHERE id = $1 AND guild_id = $2 AND status = 'validado' RETURNING user_id, quantidade", [+id, ctx.gid, ctx.uid]);
        if (!e) return ctx.info('Esta entrega já foi invalidada.');
        cfgRepo.auditar(ctx.gid, ctx.uid, 'farm.invalidar', id);
        atualizarVitrine(ctx.client, ctx.gid);
        const comps = ctx.i.message.components.map(c => c.toJSON());
        const card = comps[0];
        card.accent_color = 0xEF4444;
        card.components = card.components.filter(c => c.type !== 1);
        card.components.push(kit.texto(`⛔ **Invalidada** por <@${ctx.uid}> ${ts(new Date(), 'R')}`));
        return ctx.atualizar({ components: [card], allowed_mentions: { parse: [] } });
      },
    },
    ajuste: {
      run: async (ctx) => {
        const v = ctx.valores[0];
        const cfg = await ctx.cfg();
        if (v === 'reset') {
          return ctx.atualizar(kit.msg(kit.painel('farm', [
            kit.texto(`## ${T.e('relogio')} Dia e hora do reinício\nAtual: ${proximoReset(cfg)} (horário de Brasília)`),
            kit.linha(kit.menu({ id: 'farm:dia', placeholder: cfg.ciclo_farm === 'mensal' ? 'Dia do mês' : 'Dia da semana',
              opcoes: cfg.ciclo_farm === 'mensal'
                ? [1, 5, 10, 15, 20, 25, 28].map(d => ({ rotulo: `Dia ${d}`, valor: String(d), padrao: d === cfg.farm_reset_dia }))
                : DIAS.map((d, i) => ({ rotulo: d[0].toUpperCase() + d.slice(1), valor: String(i), padrao: i === cfg.farm_reset_dia })) })),
            kit.linha(kit.menu({ id: 'farm:hora', placeholder: 'Hora', opcoes: Array.from({ length: 24 }, (_, h) => ({ rotulo: `${String(h).padStart(2, '0')}:00`, valor: String(h), padrao: h === cfg.farm_reset_hora })) })),
            nav.voltarModulo('farm'),
          ])));
        }
        const [tipo, valor] = v.split(':');
        if (tipo === 'modo') await cfgRepo.salvar(ctx.gid, { farm_modo: valor });
        if (tipo === 'ciclo') await cfgRepo.salvar(ctx.gid, { ciclo_farm: valor, farm_reset_dia: 1 });
        if (tipo === 'print') await cfgRepo.salvar(ctx.gid, { farm_exigir_print: cfg.farm_exigir_print === false });
        atualizarVitrine(ctx.client, ctx.gid);
        return ctx.atualizar(await painel(ctx));
      },
    },
    dia: { run: async (ctx) => { await cfgRepo.salvar(ctx.gid, { farm_reset_dia: +ctx.valores[0] }); return ctx.atualizar(await painel(ctx)); } },
    hora: { run: async (ctx) => { await cfgRepo.salvar(ctx.gid, { farm_reset_hora: +ctx.valores[0] }); return ctx.atualizar(await painel(ctx)); } },
    nova: {
      abreModal: true,
      run: (ctx) => ctx.modal(kit.modal({ id: 'farm:nova_ok', titulo: 'Nova meta de farm', campos: [
        kit.campoTexto({ id: 'item', rotulo: 'Item', max: 60, placeholder: 'Ex.: Pó de ferro' }),
        kit.campoTexto({ id: 'qtd', rotulo: 'Quantidade da meta', max: 7, placeholder: 'Ex.: 500' }),
      ] })),
    },
    nova_ok: {
      run: async (ctx) => {
        const qtd = parseInt(ctx.campo('qtd').replace(/\D/g, ''), 10);
        if (!qtd || qtd <= 0) return ctx.erro('A quantidade precisa ser um número maior que zero.');
        const n = await db.one('SELECT COUNT(*)::int AS n FROM meta_farm_config WHERE guild_id = $1', [ctx.gid]);
        if (n.n >= 25) return ctx.erro('Limite de 25 metas atingido.');
        await db.query('INSERT INTO meta_farm_config (guild_id, item_nome, meta_quantidade) VALUES ($1,$2,$3)', [ctx.gid, ctx.campo('item'), qtd]);
        atualizarVitrine(ctx.client, ctx.gid);
        return ctx.atualizar(await painel(ctx));
      },
    },
    remover: {
      run: async (ctx) => {
        const lista = await metas(ctx.gid);
        return ctx.atualizar(kit.msg(kit.painel('farm', [
          kit.texto('## Remover meta\n-# O histórico de entregas dessa meta também é apagado.'),
          kit.linha(kit.menu({ id: 'farm:remover_ok', placeholder: 'Escolha a meta', opcoes: lista.map(m => ({ rotulo: m.item_nome, valor: String(m.id), descricao: `Meta ${kit.num(m.meta_quantidade)}` })) })),
          nav.voltarModulo('farm'),
        ])));
      },
    },
    remover_ok: {
      run: async (ctx) => {
        await db.query('DELETE FROM meta_farm_config WHERE id = $1 AND guild_id = $2', [+ctx.valores[0], ctx.gid]);
        cfgRepo.auditar(ctx.gid, ctx.uid, 'farm.remover_meta', ctx.valores[0]);
        atualizarVitrine(ctx.client, ctx.gid);
        return ctx.atualizar(await painel(ctx));
      },
    },
    ranking: {
      run: async (ctx) => {
        const cfg = await ctx.cfg();
        const top = await topCiclo(ctx.gid, cfg, 15);
        return ctx.atualizar(kit.msg(kit.painel('farm', [
          kit.texto(`## ${T.e('ranking')} Ranking do ciclo\n-# Desde ${ts(cfg.farm_ciclo_inicio || new Date(), 'f')}`),
          kit.sep(),
          kit.texto(top.length ? top.map((t, i) => `${kit.medalha(i)} <@${t.user_id}> — **${kit.num(t.total)}** itens em ${t.entregas} entregas`).join('\n') : 'Nenhuma entrega neste ciclo.'),
          nav.voltarModulo('farm'),
        ])));
      },
    },
    resetar: {
      run: (ctx) => ctx.atualizar(kit.msg(kit.painel('farm', [
        kit.texto('## ⚠️ Reiniciar o ciclo agora?\nO progresso de todos volta a zero. O histórico fica guardado e o resumo vai para o canal de registro.'),
        kit.linha(
          kit.botao({ id: 'farm:resetar_ok', rotulo: 'Sim, reiniciar', estilo: 'perigo' }),
          kit.botao({ id: 'qg:abrir:farm', rotulo: 'Cancelar' }),
        ),
      ], { cor: 0xEF4444 }))),
    },
    resetar_ok: {
      run: async (ctx) => {
        await reiniciar(ctx.client, ctx.gid, ctx.uid);
        cfgRepo.auditar(ctx.gid, ctx.uid, 'farm.reset');
        return ctx.atualizar(await painel(ctx));
      },
    },
    publicar: {
      run: (ctx) => ctx.atualizar(kit.msg(kit.painel('farm', [
        kit.texto(`## ${T.e('publicar')} Publicar vitrine de farm\nA vitrine mostra as metas, o progresso e os destaques, e se atualiza a cada entrega.`),
        kit.linha(kit.menuCanal({ id: 'farm:publicar_ok', placeholder: 'Canal da vitrine' })),
        nav.voltarModulo('farm'),
      ]))),
    },
    publicar_ok: {
      unico: (ctx) => ctx.valores[0],
      run: async (ctx) => {
        await ctx.adiar();
        const falta = ctx.faltaNoCanal(ctx.valores[0]); if (falta) return ctx.erro(falta, { titulo: 'O bot não consegue publicar aí' });
        const m = await publicarEm(ctx.guild, ctx.valores[0]);
        if (!m) return ctx.erro('Não consegui publicar nesse canal. Confira se o bot tem as permissões **Ver canal**, **Enviar mensagens** e **Anexar arquivos** nele.');
        ctx.feito(`Vitrine publicada em <#${m.channelId}>.`);
        await ctx.atualizar(await painel(ctx));
        return ctx.ok(`Vitrine publicada em <#${m.channelId}>.`);
      },
    },
  },
  agendas: [{
    nome: 'reset', quando: (p) => p.minuto === 0,
    run: async (client, p) => {
      const lista = await db.rows(`SELECT s.guild_id, s.ciclo_farm, s.farm_reset_dia, s.farm_reset_hora, s.farm_ciclo_inicio FROM server_config s
        WHERE COALESCE(s.farm_reset_hora, 0) = $1 AND EXISTS (SELECT 1 FROM meta_farm_config m WHERE m.guild_id = s.guild_id)`, [p.hora]);
      const vencidos = lista.filter(c => {
        if (!client.guilds.cache.has(c.guild_id)) return false;
        const dias = (Date.now() - new Date(c.farm_ciclo_inicio || 0)) / 86_400_000;
        if (c.ciclo_farm === 'diario') return dias > 0.8;
        if (c.ciclo_farm === 'mensal') return p.dia === (c.farm_reset_dia || 1) && dias > 20;
        if (p.semana !== (c.farm_reset_dia ?? 1)) return false;
        return c.ciclo_farm === 'quinzenal' ? dias > 12 : dias > 5;
      });
      await emLotes(vencidos, (c) => reiniciar(client, c.guild_id, null));
    },
  }],
};
