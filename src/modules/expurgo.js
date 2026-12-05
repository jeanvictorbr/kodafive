// Expurgo de inativos (Premium): aviso por DM antes, depois uma única ação. Nada de spam no log.
const db = require('../core/db');
const kit = require('../ui/kit');
const { cartaoDM } = require('../ui/dm');
const { cartaoLog, avatarDe } = require('../ui/logcard');
const { topoVivo } = require('../ui/topo');
const nav = require('../ui/nav');
const T = require('../ui/theme');
const cfgRepo = require('../repo/config');
const dc = require('../core/discord');
const { ts, DIA_MS } = require('../core/time');
const { emLotes } = require('../core/scheduler');

const emAviso = new Set(); // servidores com "avisar todos" em andamento

const conf = async (gid) => (await db.one('SELECT * FROM config_expurgo WHERE guild_id = $1', [gid]))
  || { guild_id: gid, ativo: false, dias_sem_ponto: 30, dias_sem_farm: 30, aviso_dias: 5 };

async function salvarConf(gid, patch) {
  const permitidas = ['ativo', 'dias_sem_ponto', 'dias_sem_farm', 'cargo_manter_id', 'cargo_remover_id', 'cargo_aplicar_id', 'canal_log_id', 'aviso_dias'];
  const k = Object.keys(patch).filter(x => permitidas.includes(x));
  if (!k.length) return;
  await db.query('INSERT INTO config_expurgo (guild_id) VALUES ($1) ON CONFLICT DO NOTHING', [gid]);
  await db.query(`UPDATE config_expurgo SET ${k.map((c, i) => `${c} = $${i + 2}`).join(', ')} WHERE guild_id = $1`, [gid, ...k.map(c => patch[c])]);
}

// Classifica os membros: quem recebe aviso, quem sai, quem voltou a ficar ativo
async function analisar(guild, c, cfg) {
  const alvoCargo = c.cargo_remover_id || cfg.cargo_aprovado_id;
  if (!alvoCargo || (!c.dias_sem_ponto && !c.dias_sem_farm)) return { erro: 'Defina o cargo da facção e pelo menos um critério de dias.' };
  const [pontos, farms, estados] = await Promise.all([
    db.rows('SELECT user_id, MAX(entrada) AS u FROM bate_ponto WHERE guild_id = $1 GROUP BY user_id', [guild.id]),
    db.rows("SELECT user_id, MAX(data_registro) AS u FROM entregas_farm WHERE guild_id = $1 AND status = 'validado' GROUP BY user_id", [guild.id]),
    db.rows('SELECT * FROM expurgo_estado WHERE guild_id = $1', [guild.id]),
  ]);
  const up = new Map(pontos.map(p => [p.user_id, new Date(p.u).getTime()]));
  const uf = new Map(farms.map(f => [f.user_id, new Date(f.u).getTime()]));
  const est = new Map(estados.map(e => [e.user_id, e]));
  const agora = Date.now();
  const aviso = Math.max(0, c.aviso_dias || 0) * DIA_MS;
  const membros = await dc.todosMembros(guild);
  const r = { avisar: [], remover: [], ativos: [], total: 0 };

  for (const m of membros.values()) {
    if (m.user.bot || !m.roles.cache.has(alvoCargo) || (c.cargo_manter_id && m.roles.cache.has(c.cargo_manter_id))) continue;
    r.total++;
    const desde = m.joinedTimestamp || 0;
    // tempo sem atividade em cada critério (se nunca fez, conta desde a entrada no servidor)
    const semPonto = agora - Math.max(up.get(m.id) || 0, desde);
    const semFarm = agora - Math.max(uf.get(m.id) || 0, desde);
    const limP = c.dias_sem_ponto * DIA_MS, limF = c.dias_sem_farm * DIA_MS;
    const inativo = (!c.dias_sem_ponto || semPonto >= limP) && (!c.dias_sem_farm || semFarm >= limF);
    const quase = (!c.dias_sem_ponto || semPonto >= limP - aviso) && (!c.dias_sem_farm || semFarm >= limF - aviso);
    const e = est.get(m.id);
    // voltou a ficar ativo, ou foi readmitido depois de um expurgo: zera o histórico
    if (e && (!quase || e.aplicado_em)) { r.ativos.push(m); if (!quase) continue; }
    if (!quase) continue;
    if (e?.aplicado_em) continue;
    if (inativo && (!aviso || (e?.avisado_em && agora - new Date(e.avisado_em).getTime() >= aviso))) r.remover.push(m);
    else if (!e?.avisado_em && aviso) r.avisar.push(m);
  }
  return r;
}

async function executar(client, guild, { manual = false } = {}) {
  const [c, cfg] = await Promise.all([conf(guild.id), cfgRepo.obter(guild.id)]);
  const r = await analisar(guild, c, cfg);
  if (r.erro) return r;
  const nome = cfg.nome_faccao || guild.name;
  for (const m of r.ativos) await db.query('DELETE FROM expurgo_estado WHERE guild_id = $1 AND user_id = $2', [guild.id, m.id]);
  for (const m of r.avisar) {
    await db.query('INSERT INTO expurgo_estado (guild_id, user_id, avisado_em) VALUES ($1,$2,NOW()) ON CONFLICT (guild_id, user_id) DO UPDATE SET avisado_em = NOW(), aplicado_em = NULL', [guild.id, m.id]);
    await dc.dm(m.user, cartaoDM({ modulo: 'expurgo', emoji: '⚠️', titulo: 'Aviso de inatividade', guild, faccao: nome, cor: 0xF59E0B,
      texto: `Identificamos que você está inativo.\nPara manter o seu cargo, registre presença${c.dias_sem_farm ? ' ou entregue farm' : ' no bate-ponto'} nos próximos **${c.aviso_dias} dias**.\nSem atividade nesse prazo, o cargo é retirado automaticamente.` }));
    await new Promise(res => setTimeout(res, 300));
  }
  const removidos = [];
  for (const m of r.remover) {
    const ok = await m.roles.remove(c.cargo_remover_id || cfg.cargo_aprovado_id, 'KodaFive • expurgo de inatividade').then(() => true).catch(() => false);
    if (!ok) continue;
    if (c.cargo_aplicar_id) await m.roles.add(c.cargo_aplicar_id, 'KodaFive • expurgo').catch(() => {});
    await db.query('INSERT INTO expurgo_estado (guild_id, user_id, aplicado_em) VALUES ($1,$2,NOW()) ON CONFLICT (guild_id, user_id) DO UPDATE SET aplicado_em = NOW()', [guild.id, m.id]);
    dc.dm(m.user, cartaoDM({ modulo: 'expurgo', emoji: '🧹', titulo: 'Cargo removido por inatividade', guild, faccao: nome, cor: 0xDC2626,
      texto: 'O prazo de aviso terminou sem atividade registrada, e seu cargo foi retirado.\nSe quiser voltar, fale com a liderança da facção.' }));
    removidos.push(m);
  }
  if (c.canal_log_id && (r.avisar.length || removidos.length)) {
    dc.enviar(client, c.canal_log_id, cartaoLog({ modulo: 'expurgo', emoji: T.e('expurgo'), titulo: `Expurgo ${manual ? 'manual' : 'automático'}`,
      linhas: [`**⚠️ Avisados:** ${r.avisar.length} • **🧹 Removidos:** ${removidos.length}`],
      lista: [
        r.avisar.length ? `**⚠️ Avisados** — têm ${c.aviso_dias} dias para voltar\n${r.avisar.slice(0, 40).map(m => `<@${m.id}>`).join(' ')}` : null,
        removidos.length ? `**🧹 Removidos**\n${removidos.slice(0, 40).map(m => `<@${m.id}>`).join(' ')}` : null,
      ].filter(Boolean).join('\n\n') }));
  }
  return { avisados: r.avisar.length, removidos: removidos.length, total: r.total };
}

// ---------------------------------------------------------------- lista de inativos (ação manual)
const DIAS_LISTA = [3, 7, 15, 30, 60];
const POR_PAGINA = 5;

// Membros da facção (sem os imunes) com quantos dias estão sem bater ponto, do mais sumido ao menos.
async function semPonto(guild, c, cfg) {
  const alvo = c.cargo_remover_id || cfg.cargo_aprovado_id;
  if (!alvo) return null;
  const [pontos, estados] = await Promise.all([
    db.rows('SELECT user_id, MAX(entrada) AS u FROM bate_ponto WHERE guild_id = $1 GROUP BY user_id', [guild.id]),
    db.rows('SELECT user_id, avisado_em FROM expurgo_estado WHERE guild_id = $1 AND aplicado_em IS NULL', [guild.id]),
  ]);
  const up = new Map(pontos.map(p => [p.user_id, new Date(p.u).getTime()]));
  const av = new Map(estados.map(e => [e.user_id, e.avisado_em]));
  const agora = Date.now();
  const lista = [];
  for (const m of (await dc.todosMembros(guild)).values()) {
    if (m.user.bot || !m.roles.cache.has(alvo) || (c.cargo_manter_id && m.roles.cache.has(c.cargo_manter_id))) continue;
    const ultimo = up.get(m.id) || null;
    const base = Math.max(ultimo || 0, m.joinedTimestamp || 0);
    lista.push({ m, ultimo, dias: Math.floor((agora - base) / DIA_MS), avisado: av.get(m.id) || null });
  }
  return { alvo, lista: lista.sort((a, b) => b.dias - a.dias) };
}

const avisadoHoje = (x) => x.avisado && Date.now() - new Date(x.avisado).getTime() < DIA_MS;

async function telaInativos(ctx, dias, pagina, nota) {
  const [c, cfg] = await Promise.all([conf(ctx.gid), ctx.cfg()]);
  const r = await semPonto(ctx.guild, c, cfg);
  if (!r) return kit.msg(kit.painel('expurgo', [
    kit.texto('## 💤 Inativos\nDefina primeiro o **cargo da facção** no Expurgo para o bot saber quem avaliar.'),
    nav.voltarModulo('expurgo'),
  ]));
  const filtrados = r.lista.filter(x => x.dias >= dias);
  const p = nav.paginar(filtrados, pagina, POR_PAGINA);
  const itens = [
    kit.texto(`## 💤 Inativos • sem ponto há ${dias}+ dias\n**${filtrados.length}** de ${r.lista.length} membros da facção${c.cargo_manter_id ? ' (imunes fora da lista)' : ''}`),
    nota ? kit.texto(nota) : null,
    kit.linha(kit.menu({ id: 'expurgo:inativos_dias', placeholder: 'Dias sem ponto', opcoes: DIAS_LISTA.map(d => ({ rotulo: `Sem ponto há ${d}+ dias`, valor: String(d), padrao: d === dias })) })),
    kit.sep(),
  ];
  if (!filtrados.length) itens.push(kit.texto('-# Ninguém está nessa situação. A facção está em dia.'));
  for (const x of p.itens) {
    const quando = x.ultimo ? `último ponto ${ts(x.ultimo, 'R')}` : 'nunca bateu ponto';
    itens.push(kit.texto(`**${x.m.displayName}** • <@${x.m.id}>\n-# ${x.dias} dias • ${quando}${x.avisado ? ` • ⚠️ avisado ${ts(x.avisado, 'R')}` : ''}`));
    itens.push(kit.linha(
      kit.botao({ id: `expurgo:avisar1:${x.m.id}:${dias}:${p.pagina}`, rotulo: avisadoHoje(x) ? 'Avisado hoje' : 'Avisar por DM', emoji: { name: '✉️' }, desativado: avisadoHoje(x) }),
      kit.botao({ id: `expurgo:remover1:${x.m.id}:${dias}:${p.pagina}`, rotulo: 'Expurgar', estilo: 'perigo', emoji: { name: '🧹' } }),
    ));
  }
  const paraAvisar = filtrados.filter(x => !avisadoHoje(x)).length;
  itens.push(kit.sep(), nav.botoesPagina(`expurgo:inativos:${dias}`, p.pagina, p.total), nav.voltarModulo('expurgo', [
    kit.botao({ id: `expurgo:avisartodos:${dias}`, rotulo: `Avisar todos (${paraAvisar})`, estilo: 'primario', emoji: { name: '✉️' }, desativado: !paraAvisar }),
    kit.botao({ id: `expurgo:inativos:${dias}:${p.pagina}`, emoji: 'atualizar' }),
  ]));
  return kit.msg(kit.painel('expurgo', itens));
}

async function avisarInativo(guild, cfg, x) {
  const nome = cfg.nome_faccao || guild.name;
  const ok = await dc.dm(x.m.user, cartaoDM({ modulo: 'expurgo', emoji: '⚠️', titulo: 'Aviso de inatividade', guild, faccao: nome, cor: 0xF59E0B,
    texto: `Você está há **${x.dias} dias** sem registrar ponto.\nPara manter o seu cargo, volte a bater ponto o quanto antes.\nSem atividade, a liderança pode retirar o seu cargo.` }));
  // conta como aviso do expurgo automático: o prazo de aviso começa agora
  await db.query('INSERT INTO expurgo_estado (guild_id, user_id, avisado_em) VALUES ($1,$2,NOW()) ON CONFLICT (guild_id, user_id) DO UPDATE SET avisado_em = NOW(), aplicado_em = NULL', [guild.id, x.m.id]);
  return ok;
}

async function painel(ctx) {
  const c = await conf(ctx.gid);
  const cfg = await ctx.cfg();
  const op = (lista, sel, sufixo) => lista.map(d => ({ rotulo: d ? `${d} ${sufixo}` : 'Não usar', valor: String(d), padrao: d === sel }));
  const t = await topoVivo(ctx.guild, 'expurgo', {
    titulo: 'Expurgo de Inativos', sub: 'Todo dia às 12h: avisa por DM quem está sumindo e, se não voltar, retira o cargo.',
    kpis: [
      { rotulo: 'Situação', valor: c.ativo ? 'Ligado' : 'Desligado', tom: c.ativo ? 'ok' : null },
      { rotulo: 'Dias sem ponto', valor: c.dias_sem_ponto || '—' },
      { rotulo: 'Dias sem farm', valor: c.dias_sem_farm || '—' },
      { rotulo: 'Aviso prévio', valor: c.aviso_dias ? `${c.aviso_dias} dias` : '—' },
    ],
    ajustes: [
      { rotulo: 'Regra de dias', ok: !!(c.dias_sem_ponto || c.dias_sem_farm) },
      { rotulo: 'Cargo da facção', ok: !!(c.cargo_remover_id || cfg.cargo_aprovado_id) },
      { rotulo: 'Canal de registro', ok: !!c.canal_log_id },
    ],
  });
  return { ...kit.msg(kit.painel('expurgo', [
    ...t.itens,
    kit.sep(),
    kit.texto([
      `${kit.status(c.ativo, 'Ligado', 'Desligado')}`,
      kit.campo('Regra', `Sem ponto há **${c.dias_sem_ponto || '—'}** dias${c.dias_sem_farm ? ` e sem farm há **${c.dias_sem_farm}** dias` : ''} • aviso **${c.aviso_dias}** dias antes`),
      kit.campo('Cargo da facção (retirado)', kit.cargo(c.cargo_remover_id || cfg.cargo_aprovado_id)),
      kit.campo('Imunes', kit.cargo(c.cargo_manter_id)),
      kit.campo('Cargo aplicado ao removido', kit.cargo(c.cargo_aplicar_id)),
      kit.campo('Registro', kit.canal(c.canal_log_id)),
    ].join('\n')),
    kit.sep(),
    kit.linha(kit.menu({ id: 'expurgo:dias:dias_sem_ponto', placeholder: 'Dias sem ponto', opcoes: op([0, 7, 10, 15, 20, 30, 45, 60], c.dias_sem_ponto, 'dias sem ponto') })),
    kit.linha(kit.menu({ id: 'expurgo:dias:dias_sem_farm', placeholder: 'Dias sem farm', opcoes: op([0, 7, 10, 15, 20, 30, 45, 60], c.dias_sem_farm, 'dias sem farm') })),
    kit.linha(kit.menu({ id: 'expurgo:dias:aviso_dias', placeholder: 'Aviso prévio', opcoes: op([0, 2, 3, 5, 7], c.aviso_dias, 'dias de aviso') })),
    kit.linha(kit.menu({ id: 'expurgo:cargos', placeholder: 'Configurar cargos e canal…', opcoes: [
      { rotulo: 'Cargo da facção (retirado)', valor: 'cargo_remover_id', emoji: 'cargo' },
      { rotulo: 'Cargo imune', valor: 'cargo_manter_id', emoji: 'cargo' },
      { rotulo: 'Cargo aplicado ao removido', valor: 'cargo_aplicar_id', emoji: 'cargo' },
      { rotulo: 'Canal de registro', valor: 'canal_log_id', emoji: 'canal' },
    ] })),
    nav.voltar([
      kit.botao({ id: 'expurgo:alternar', rotulo: c.ativo ? 'Desligar' : 'Ligar', estilo: c.ativo ? 'perigo' : 'sucesso' }),
      kit.botao({ id: 'expurgo:simular', rotulo: 'Simular agora', estilo: 'primario', emoji: { name: '🔎' } }),
      kit.botao({ id: 'expurgo:inativos:7:0', rotulo: 'Ver inativos', emoji: { name: '💤' } }),
    ]),
  ]), { efemero: true }), ...t.anexo };
}

module.exports = {
  nome: 'expurgo',
  painel, analisar, executar, semPonto,
  rotas: {
    inativos: { vip: true, run: async (ctx, [dias, pag]) => { await ctx.adiar('update'); return ctx.atualizar(await telaInativos(ctx, +dias || 7, +pag || 0)); } },
    inativos_dias: { vip: true, run: async (ctx) => { await ctx.adiar('update'); return ctx.atualizar(await telaInativos(ctx, +ctx.valores[0] || 7, 0)); } },
    avisar1: {
      vip: true,
      run: async (ctx, [uid, dias, pag]) => {
        await ctx.adiar('update');
        const [c, cfg] = await Promise.all([conf(ctx.gid), ctx.cfg()]);
        const x = (await semPonto(ctx.guild, c, cfg))?.lista.find(y => y.m.id === uid);
        let nota;
        if (!x) nota = '-# ⚠️ Esse membro não está mais na facção.';
        else if (avisadoHoje(x)) nota = `-# ℹ️ <@${uid}> já foi avisado nas últimas 24 horas.`;
        else {
          const ok = await avisarInativo(ctx.guild, cfg, x);
          cfgRepo.auditar(ctx.gid, ctx.uid, 'expurgo.avisar', uid);
          nota = ok ? `-# ✅ Aviso enviado para <@${uid}>.` : `-# ⚠️ <@${uid}> está com a DM fechada. O aviso ficou registrado mesmo assim.`;
        }
        return ctx.atualizar(await telaInativos(ctx, +dias || 7, +pag || 0, nota));
      },
    },
    avisartodos: {
      vip: true,
      run: async (ctx, [dias]) => {
        if (emAviso.has(ctx.gid)) return ctx.info('Os avisos já estão sendo enviados. Aguarde terminar.');
        emAviso.add(ctx.gid);
        try {
          await ctx.adiar('update');
          const [c, cfg] = await Promise.all([conf(ctx.gid), ctx.cfg()]);
          const alvos = ((await semPonto(ctx.guild, c, cfg))?.lista || []).filter(x => x.dias >= (+dias || 7) && !avisadoHoje(x)).slice(0, 100);
          let ok = 0;
          for (const x of alvos) {
            if (await avisarInativo(ctx.guild, cfg, x)) ok++;
            await new Promise(r => setTimeout(r, 400)); // ritmo seguro para não ser bloqueado pelo Discord
          }
          cfgRepo.auditar(ctx.gid, ctx.uid, 'expurgo.avisar_todos', `${ok}/${alvos.length}`);
          const fechadas = alvos.length - ok;
          return ctx.atualizar(await telaInativos(ctx, +dias || 7, 0, `-# ✅ Aviso entregue para **${ok}** de **${alvos.length}** membros.${fechadas ? ` ${fechadas} com DM fechada.` : ''}`));
        } finally { emAviso.delete(ctx.gid); }
      },
    },
    remover1: {
      vip: true,
      run: (ctx, [uid, dias, pag]) => ctx.atualizar(kit.msg(kit.painel('expurgo', [
        kit.texto(`## 🧹 Expurgar membro\nRetirar o cargo da facção de <@${uid}> por inatividade?\n-# O membro recebe uma DM avisando. Dá para devolver o cargo depois, manualmente.`),
        kit.linha(
          kit.botao({ id: `expurgo:remover_ok:${uid}:${dias}:${pag}`, rotulo: 'Expurgar', estilo: 'perigo', emoji: { name: '🧹' } }),
          kit.botao({ id: `expurgo:inativos:${dias}:${pag}`, rotulo: 'Cancelar' }),
        ),
      ]))),
    },
    remover_ok: {
      vip: true,
      run: async (ctx, [uid, dias, pag]) => {
        await ctx.adiar('update');
        const [c, cfg] = await Promise.all([conf(ctx.gid), ctx.cfg()]);
        const alvo = c.cargo_remover_id || cfg.cargo_aprovado_id;
        const m = alvo ? await ctx.guild.members.fetch(uid).catch(() => null) : null;
        let nota;
        if (!m || !m.roles.cache.has(alvo)) nota = `-# ℹ️ <@${uid}> já não tem o cargo da facção.`;
        else if (!(await m.roles.remove(alvo, `KodaFive • expurgo manual por ${ctx.uid}`).then(() => true).catch(() => false))) {
          nota = '-# ⚠️ Não consegui retirar o cargo. O cargo do bot precisa estar acima do cargo da facção.';
        } else {
          if (c.cargo_aplicar_id) await m.roles.add(c.cargo_aplicar_id, 'KodaFive • expurgo manual').catch(() => {});
          await db.query('INSERT INTO expurgo_estado (guild_id, user_id, aplicado_em) VALUES ($1,$2,NOW()) ON CONFLICT (guild_id, user_id) DO UPDATE SET aplicado_em = NOW()', [ctx.gid, uid]);
          const nome = cfg.nome_faccao || ctx.guild.name;
          dc.dm(m.user, cartaoDM({ modulo: 'expurgo', emoji: '🧹', titulo: 'Cargo removido por inatividade', guild: ctx.guild, faccao: nome, cor: 0xDC2626,
            texto: 'A liderança retirou o seu cargo por falta de atividade no bate-ponto.\nSe quiser voltar, fale com a liderança da facção.' }));
          if (c.canal_log_id) {
            dc.enviar(ctx.client, c.canal_log_id, cartaoLog({ modulo: 'expurgo', emoji: T.e('expurgo'), titulo: 'Expurgo manual', avatar: avatarDe(m.user),
              linhas: [`**Membro:** <@${uid}>`, `**Por:** <@${ctx.uid}>`, '**Motivo:** inatividade no bate-ponto'] }));
          }
          cfgRepo.auditar(ctx.gid, ctx.uid, 'expurgo.remover', uid);
          nota = `-# ✅ <@${uid}> foi expurgado.`;
        }
        return ctx.atualizar(await telaInativos(ctx, +dias || 7, +pag || 0, nota));
      },
    },
    dias: { vip: true, run: async (ctx, [campo]) => { await salvarConf(ctx.gid, { [campo]: +ctx.valores[0] }); return ctx.atualizar(await painel(ctx)); } },
    cargos: {
      vip: true,
      run: (ctx) => {
        const campo = ctx.valores[0];
        const ehCanal = campo === 'canal_log_id';
        return ctx.atualizar(kit.msg(kit.painel('expurgo', [
          kit.texto(`## ${ehCanal ? 'Canal de registro' : 'Escolha o cargo'}`),
          kit.linha(ehCanal ? kit.menuCanal({ id: `expurgo:salvar:${campo}` }) : kit.menuCargo({ id: `expurgo:salvar:${campo}` })),
          nav.voltarModulo('expurgo'),
        ])));
      },
    },
    salvar: { vip: true, run: async (ctx, [campo]) => { await salvarConf(ctx.gid, { [campo]: ctx.valores[0] }); return ctx.atualizar(await painel(ctx)); } },
    alternar: {
      vip: true,
      run: async (ctx) => {
        const c = await conf(ctx.gid);
        await salvarConf(ctx.gid, { ativo: !c.ativo });
        cfgRepo.auditar(ctx.gid, ctx.uid, 'expurgo.alternar', String(!c.ativo));
        return ctx.atualizar(await painel(ctx));
      },
    },
    simular: {
      vip: true,
      run: async (ctx) => {
        await ctx.adiar('update');
        const r = await analisar(ctx.guild, await conf(ctx.gid), await ctx.cfg());
        if (r.erro) return ctx.erro(r.erro);
        return ctx.atualizar(kit.msg(kit.painel('expurgo', [
          kit.texto(`## 🔎 Simulação (nada foi alterado)\n**${r.total}** membros avaliados`),
          kit.texto(`**⚠️ Receberiam aviso: ${r.avisar.length}**\n${r.avisar.slice(0, 30).map(m => `<@${m.id}>`).join(' ') || '-# ninguém'}`),
          kit.texto(`**🧹 Seriam removidos: ${r.remover.length}**\n${r.remover.slice(0, 30).map(m => `<@${m.id}>`).join(' ') || '-# ninguém'}`),
          nav.voltarModulo('expurgo', [kit.botao({ id: 'expurgo:rodar', rotulo: 'Executar agora', estilo: 'perigo', desativado: !r.avisar.length && !r.remover.length })]),
        ])));
      },
    },
    rodar: {
      vip: true,
      run: async (ctx) => {
        await ctx.adiar('update');
        const r = await executar(ctx.client, ctx.guild, { manual: true });
        if (r.erro) return ctx.erro(r.erro);
        cfgRepo.auditar(ctx.gid, ctx.uid, 'expurgo.manual', `${r.avisados}/${r.removidos}`);
        await ctx.atualizar(await painel(ctx));
        return ctx.ok(`Expurgo executado: **${r.avisados}** avisados e **${r.removidos}** removidos.`);
      },
    },
  },
  agendas: [{
    nome: 'diario', quando: (p) => p.hora === 12 && p.minuto === 5,
    run: async (client) => {
      const lista = await db.rows('SELECT guild_id FROM config_expurgo WHERE ativo = true');
      const validos = [];
      for (const l of lista) {
        const g = client.guilds.cache.get(l.guild_id);
        if (g && await cfgRepo.premium(await cfgRepo.obter(l.guild_id))) validos.push(g);
      }
      await emLotes(validos, (g) => executar(client, g), { lote: 2, pausa: 3000 });
    },
  }],
};
