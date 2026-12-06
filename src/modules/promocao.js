// Promoção automática (Premium): a liderança define metas por cargo; todo dia às 12h o bot confere
// quem bateu e manda a sugestão com Promover / Adiar / Recusar. Nunca promove sozinho.
const db = require('../core/db');
const kit = require('../ui/kit');
const nav = require('../ui/nav');
const T = require('../ui/theme');
const cfgRepo = require('../repo/config');
const dc = require('../core/discord');
const perms = require('../core/perms');
const { ts, DIA_MS } = require('../core/time');
const { emLotes } = require('../core/scheduler');
const { criarCache } = require('../core/cache');
const paineis = require('../ui/paineis');

const LIMITES = { regras: 10, cardsPorDia: 15, adiarDias: 7, recusaDias: 30, quaseLa: 0.75 };
const CONDUTA = {
  limpa: { curto: 'conduta limpa', longo: 'Sem suspensão e sem advertência em 30 dias' },
  sem_susp: { curto: 'sem suspensão', longo: 'Sem suspensão ativa' },
  ignorar: { curto: null, longo: 'Não conta' },
};
const STATUS = {
  pendente: { t: 'Pronto para promoção', cor: 0x84CC16 },
  promovido: { t: 'Promovido', cor: 0x10B981 },
  adiado: { t: 'Promoção adiada', cor: 0xF59E0B },
  recusado: { t: 'Promoção recusada', cor: 0xEF4444 },
  expirado: { t: 'Sugestão encerrada', cor: 0x64748B },
};

// ---------------------------------------------------------------- configuração
const conf = async (gid) => (await db.one('SELECT * FROM promo_config WHERE guild_id = $1', [gid]))
  || { guild_id: gid, ativo: false, remover_anterior: true };

async function salvarConf(gid, patch) {
  const permitidas = ['ativo', 'canal_id', 'cargo_aprovador_id', 'canal_anuncio_id', 'remover_anterior'];
  const k = Object.keys(patch).filter(x => permitidas.includes(x));
  if (!k.length) return;
  await db.query('INSERT INTO promo_config (guild_id) VALUES ($1) ON CONFLICT DO NOTHING', [gid]);
  await db.query(`UPDATE promo_config SET ${k.map((c, i) => `${c} = $${i + 2}`).join(', ')} WHERE guild_id = $1`, [gid, ...k.map(c => patch[c])]);
}

const regrasDe = (gid) => db.rows('SELECT * FROM promo_regras WHERE guild_id = $1 ORDER BY id', [gid]);
const posicao = (guild, id) => guild?.roles?.cache?.get(id)?.position ?? -1;
const nomeCargo = (guild, id) => guild?.roles?.cache?.get(id)?.name || 'cargo apagado';
// regras na ordem da hierarquia (cargo de origem mais baixo primeiro)
const ordenar = (guild, regras) => [...regras].sort((a, b) => posicao(guild, a.cargo_de_id) - posicao(guild, b.cargo_de_id));

function resumoRegra(r) {
  return [
    r.horas_min ? `⏱️ ${r.horas_min} h de ponto` : null,
    r.farm_min ? `📦 ${kit.num(r.farm_min)} de farm` : null,
    r.nivel_min ? `🏅 nível ${r.nivel_min}` : null,
    r.dias_min ? `📅 ${r.dias_min} dias no servidor` : null,
    CONDUTA[r.conduta]?.curto ? `⚖️ ${CONDUTA[r.conduta].curto}` : null,
  ].filter(Boolean).join(' • ') + (r.horas_min || r.farm_min ? ' (em 30 dias)' : '');
}

// ---------------------------------------------------------------- motor
// Números de vários membros em 4 consultas (não importa o tamanho da facção)
async function metricas(gid, ids) {
  const mapa = new Map(ids.map(id => [id, { horas: 0, farm: 0, nivel: 1, suspenso: false, pun: 0 }]));
  if (!ids.length) return mapa;
  const [h, f, x, c] = await Promise.all([
    db.rows(`SELECT user_id, SUM(EXTRACT(EPOCH FROM (COALESCE(saida, NOW()) - entrada)))::int AS s FROM bate_ponto
      WHERE guild_id = $1 AND user_id = ANY($2) AND entrada > NOW() - INTERVAL '30 days' GROUP BY user_id`, [gid, ids]),
    db.rows(`SELECT user_id, SUM(quantidade)::int AS q FROM entregas_farm
      WHERE guild_id = $1 AND user_id = ANY($2) AND status = 'validado' AND data_registro > NOW() - INTERVAL '30 days' GROUP BY user_id`, [gid, ids]),
    db.rows('SELECT user_id, nivel FROM membros WHERE guild_id = $1 AND user_id = ANY($2)', [gid, ids]),
    db.rows(`SELECT user_id, BOOL_OR(tipo = 'suspensao' AND ativa) AS suspenso,
      COUNT(*) FILTER (WHERE tipo IN ('advertencia', 'suspensao') AND data > NOW() - INTERVAL '30 days')::int AS pun
      FROM conduta WHERE guild_id = $1 AND user_id = ANY($2) GROUP BY user_id`, [gid, ids]),
  ]);
  for (const r of h) mapa.get(r.user_id).horas = Number(r.s) / 3600;
  for (const r of f) mapa.get(r.user_id).farm = Number(r.q);
  for (const r of x) mapa.get(r.user_id).nivel = Number(r.nivel) || 1;
  for (const r of c) Object.assign(mapa.get(r.user_id), { suspenso: !!r.suspenso, pun: Number(r.pun) });
  return mapa;
}

function avaliar(r, met, m) {
  const dias = m?.joinedTimestamp ? Math.floor((Date.now() - m.joinedTimestamp) / DIA_MS) : 0;
  const itens = [];
  if (r.horas_min) itens.push({ e: '⏱️', rotulo: 'Ponto em 30 dias', atual: Math.floor(met.horas * 10) / 10, meta: r.horas_min, un: ' h' });
  if (r.farm_min) itens.push({ e: '📦', rotulo: 'Farm em 30 dias', atual: met.farm, meta: r.farm_min });
  if (r.nivel_min) itens.push({ e: '🏅', rotulo: 'Nível de XP', atual: met.nivel, meta: r.nivel_min });
  if (r.dias_min) itens.push({ e: '📅', rotulo: 'Dias no servidor', atual: dias, meta: r.dias_min });
  for (const i of itens) i.ok = i.atual >= i.meta;
  let conduta = null;
  if (r.conduta !== 'ignorar') conduta = { e: '⚖️', rotulo: CONDUTA[r.conduta]?.longo || r.conduta, ok: r.conduta === 'limpa' ? !met.suspenso && !met.pun : !met.suspenso };
  // progresso médio das metas numéricas (base do "quase lá")
  const pct = itens.length ? itens.reduce((s, i) => s + Math.min(1, i.atual / i.meta), 0) / itens.length : 1;
  return { ok: itens.every(i => i.ok) && (!conduta || conduta.ok), itens, conduta, pct };
}

const linhaItem = (i) => `${i.ok ? '✅' : '▫️'} ${i.e} **${i.rotulo}:** ${kit.num(i.atual)}${i.un || ''} de ${kit.num(i.meta)}${i.un || ''}`;
const linhasAvaliacao = (av) => [...av.itens.map(linhaItem), av.conduta ? `${av.conduta.ok ? '✅' : '⛔'} ${av.conduta.e} **Conduta:** ${av.conduta.rotulo}` : null].filter(Boolean).join('\n');

// A regra que vale para o membro: a do cargo mais alto que ele tem e que ainda leva a um cargo que ele não tem
function regraPara(guild, m, regras) {
  return regras.filter(r => m.roles.cache.has(r.cargo_de_id) && !m.roles.cache.has(r.cargo_para_id))
    .sort((a, b) => posicao(guild, b.cargo_de_id) - posicao(guild, a.cargo_de_id))[0] || null;
}

async function candidatos(guild, regras, { regraId } = {}) {
  const membros = await dc.todosMembros(guild);
  const lista = [];
  for (const m of membros.values()) {
    if (m.user?.bot) continue;
    const r = regraPara(guild, m, regras);
    if (r && (!regraId || r.id === regraId)) lista.push({ m, r });
  }
  const met = await metricas(guild.id, lista.map(x => x.m.id));
  return lista.map(x => ({ ...x, av: avaliar(x.r, met.get(x.m.id), x.m) }));
}

// Quem não deve receber sugestão agora (pendente, adiado, recusado há pouco ou recém-promovido)
async function bloqueios(gid) {
  const rows = await db.rows(`SELECT user_id, cargo_para_id, status FROM promo_sugestoes WHERE guild_id = $1 AND (
      status = 'pendente'
      OR (status = 'adiado' AND adiado_ate > NOW())
      OR (status = 'recusado' AND decidido_em > NOW() - make_interval(days => $2))
      OR (status = 'promovido' AND decidido_em > NOW() - INTERVAL '7 days'))`, [gid, LIMITES.recusaDias]);
  const s = new Set();
  for (const r of rows) s.add(r.status === 'pendente' ? r.user_id : `${r.user_id}:${r.cargo_para_id}`);
  return s;
}

function cardSugestao(s, user, { decisao } = {}) {
  const st = STATUS[s.status] || STATUS.expirado;
  const pend = s.status === 'pendente';
  const av = s.metricas || { itens: [] };
  return kit.msg(kit.painel('promocao', [
    kit.secao([
      `## ${T.e('promocao')} ${st.t}`,
      `<@${s.user_id}> ${pend ? 'cumpriu os requisitos para' : '→'} <@&${s.cargo_para_id}>\n-# Cargo atual: <@&${s.cargo_de_id}> • sugestão #${s.id} • ${ts(s.criado_em, 'R')}`,
    ], kit.thumb(user?.displayAvatarURL?.({ size: 256 }) || T.asset('logo/kodafive-icone.png'))),
    kit.sep(),
    kit.texto(linhasAvaliacao(av) || '-# Sem metas registradas.'),
    decisao ? kit.sep() : null,
    decisao ? kit.texto(decisao) : null,
    pend ? kit.linha(
      kit.botao({ id: `promocao:promover:${s.id}`, rotulo: 'Promover', estilo: 'sucesso', emoji: 'promocao' }),
      kit.botao({ id: `promocao:adiar:${s.id}`, rotulo: `Adiar ${LIMITES.adiarDias} dias`, emoji: 'relogio' }),
      kit.botao({ id: `promocao:recusar:${s.id}`, rotulo: 'Recusar', estilo: 'perigo', emoji: 'erro' }),
    ) : null,
    kit.rodape('O KodaFive sugere, a liderança decide'),
  ], { cor: st.cor }), { mencoes: { parse: [] } });
}

// Confere a facção e manda as sugestões novas. Retorna { enviados, qualificados } ou { erro }.
async function verificar(client, guild) {
  const [c, regras] = await Promise.all([conf(guild.id), regrasDe(guild.id)]);
  if (!regras.length) return { erro: 'Crie pelo menos uma regra de promoção.' };
  if (!c.canal_id) return { erro: 'Escolha o canal onde a liderança recebe as sugestões.' };
  const prontos = (await candidatos(guild, regras)).filter(x => x.av.ok);
  const bloq = await bloqueios(guild.id);
  const novos = prontos.filter(x => !bloq.has(x.m.id) && !bloq.has(`${x.m.id}:${x.r.cargo_para_id}`));
  let enviados = 0;
  for (const x of novos.slice(0, LIMITES.cardsPorDia)) {
    let s;
    try {
      s = await db.one(`INSERT INTO promo_sugestoes (guild_id, user_id, regra_id, cargo_de_id, cargo_para_id, metricas)
        VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`, [guild.id, x.m.id, x.r.id, x.r.cargo_de_id, x.r.cargo_para_id, JSON.stringify({ itens: x.av.itens, conduta: x.av.conduta })]);
    } catch { continue; } // já tem sugestão pendente (corrida entre execuções)
    const msg = await dc.enviar(client, c.canal_id, cardSugestao(s, x.m.user));
    if (!msg) {
      await db.query('DELETE FROM promo_sugestoes WHERE id = $1', [s.id]);
      return { erro: 'Não consegui enviar no canal das sugestões. Confira se o bot pode ver e enviar mensagens nele.', enviados };
    }
    await db.query('UPDATE promo_sugestoes SET canal_id = $2, mensagem_id = $3 WHERE id = $1', [s.id, c.canal_id, msg.id]);
    enviados++;
  }
  return { enviados, qualificados: prontos.length, restantes: Math.max(0, novos.length - enviados) };
}

// Progresso do membro rumo ao próximo cargo (aparece no /perfil)
// Dados do progresso (para o /perfil montar a barra viva). null se não houver regra para o membro.
async function progressoDados(guild, uid) {
  if (!guild) return null;
  const c = await conf(guild.id);
  if (!c.ativo || !(await cfgRepo.premium(await cfgRepo.obter(guild.id)))) return null;
  const m = await dc.membro(guild, uid);
  if (!m) return null;
  const r = regraPara(guild, m, await regrasDe(guild.id));
  if (!r) return null;
  return { r, av: avaliar(r, (await metricas(guild.id, [uid])).get(uid), m) };
}

// O que falta, numa frase (em vez de 4 linhas técnicas)
function oQueFalta(av) {
  if (av.ok) return 'Metas batidas! A liderança recebe a sua sugestão na próxima conferência.';
  const nomes = { '⏱️': 'ponto', '📦': 'farm', '🏅': 'nível', '📅': 'tempo de casa' };
  const faltas = av.itens.filter(i => !i.ok).map(i => {
    const resto = Math.max(0, i.meta - i.atual);
    const qtd = i.e === '⏱️' ? `${String(Math.ceil(resto * 10) / 10).replace('.', ',')} h` : i.e === '📅' ? `${resto} ${resto === 1 ? 'dia' : 'dias'}` : i.e === '🏅' ? `${resto} ${resto === 1 ? 'nível' : 'níveis'}` : kit.num(resto);
    return { nome: nomes[i.e] || i.rotulo.toLowerCase(), qtd };
  });
  const conduta = av.conduta && !av.conduta.ok;
  if (!faltas.length && conduta) return 'Só falta a conduta: fique sem punição e a liderança recebe a sua sugestão.';
  if (faltas.length === 1 && !conduta) return `Falta só ${faltas[0].nome === 'tempo de casa' ? 'o tempo de casa' : `o ${faltas[0].nome}`}: mais ${faltas[0].qtd} e a liderança recebe a sua sugestão.`;
  return `Faltam ${faltas.map(f => `${f.nome} (${f.qtd})`).join(', ')}${conduta ? ' e a conduta limpa' : ''}.`;
}

async function progresso(guild, uid) {
  const d = await progressoDados(guild, uid);
  if (!d) return null;
  const { r, av } = d;
  return `### ${T.e('promocao')} Próxima promoção: <@&${r.cargo_para_id}>\n${kit.barra(Math.round(av.pct * 100), 100, 14)}\n${linhasAvaliacao(av)}` +
    (av.ok ? '\n-# ✅ Metas batidas! A liderança recebe a sugestão na próxima conferência.' : '');
}

// ---------------------------------------------------------------- painéis
// ---------------------------------------------------------------- painéis (abas)
const ABAS = [['escada', 'Escada'], ['regras', 'Regras'], ['quase', 'Quase lá'], ['historico', 'Histórico']];
const semente = (x) => [...String(x)].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 2147483647, 7);
const nomeFaccao = (guild, cfg) => (cfg.nome_faccao && cfg.nome_faccao !== 'Nossa Facção' ? cfg.nome_faccao : guild?.name || 'Facção');
const linkMsg = (gid, s) => (s.canal_id && s.mensagem_id ? `https://discord.com/channels/${gid}/${s.canal_id}/${s.mensagem_id}` : null);

// Escada: cargos das regras em ordem de hierarquia, quantos membros em cada, quem já bateu e quem está quase.
// Guardada 60 s por servidor (abrir as abas não refaz a conta da facção inteira).
const escadas = criarCache({ ttl: 60_000, max: 300 });
const esquecerEscada = (gid) => escadas.delete(gid);

function escada(guild, cfg) {
  return escadas.obter(guild.id, async () => {
    const regras = await regrasDe(guild.id);
    if (!regras.length) return { degraus: [], prontos: 0, quase: 0, png: null };
    const lista = await candidatos(guild, regras);
    const membros = await dc.todosMembros(guild);
    const ids = [...new Set(regras.flatMap(r => [r.cargo_de_id, r.cargo_para_id]))].filter(id => guild.roles.cache.has(id))
      .sort((a, b) => posicao(guild, a) - posicao(guild, b));
    const contagem = new Map(ids.map(id => [id, 0]));
    for (const m of membros.values()) if (!m.user?.bot) for (const id of ids) if (m.roles.cache.has(id)) contagem.set(id, contagem.get(id) + 1);
    const pessoa = (x) => ({ id: x.m.id, nome: nomeMembro(x.m), avatarUrl: x.m.user?.displayAvatarURL?.({ extension: 'png', size: 128 }) || null, pct: x.av.pct });
    const prontos = lista.filter(x => x.av.ok);
    const quase = lista.filter(x => !x.av.ok && x.av.pct >= LIMITES.quaseLa).sort((a, b) => b.av.pct - a.av.pct);
    const degraus = ids.map(id => ({
      id, nome: nomeCargo(guild, id), membros: contagem.get(id) || 0,
      prontos: prontos.filter(x => x.r.cargo_de_id === id).map(pessoa),
      quase: quase.filter(x => x.r.cargo_de_id === id).map(pessoa),
    }));
    const png = await paineis.escada(`escada:${guild.id}`, {
      faccao: nomeFaccao(guild, cfg), prontos: prontos.length, quase: quase.length, degraus, semente: semente(guild.id),
    });
    return { degraus, prontos: prontos.length, quase: quase.length, png };
  });
}

const abas = (atual, contas = {}) => kit.linha(ABAS.map(([id, rotulo]) => kit.botao({
  id: `promocao:aba:${id}`, rotulo: contas[id] != null ? `${rotulo} (${contas[id]})` : rotulo,
  estilo: id === atual ? 'primario' : 'secundario', desativado: id === atual,
})));

async function painel(ctx, aba = 'escada') {
  if (!ABAS.some(a => a[0] === aba)) aba = 'escada';
  const [c, regras, st, cfg] = await Promise.all([
    conf(ctx.gid), regrasDe(ctx.gid),
    db.one(`SELECT COUNT(*) FILTER (WHERE status = 'pendente')::int AS pend,
      COUNT(*) FILTER (WHERE status = 'promovido' AND decidido_em > NOW() - INTERVAL '30 days')::int AS prom
      FROM promo_sugestoes WHERE guild_id = $1`, [ctx.gid]),
    ctx.cfg(),
  ]);
  const ord = ordenar(ctx.guild, regras);
  const contas = { regras: ord.length };
  const statusLinha = `${kit.selo(c.ativo ? 'verde' : 'vermelho')} **${c.ativo ? 'Ligado' : 'Desligado'}** • sugestões em ${kit.canal(c.canal_id)} • anúncio ${c.canal_anuncio_id ? `em ${kit.canal(c.canal_anuncio_id)}` : '`desligado`'}`;

  // sem regra: estado vazio amigável, em qualquer aba
  if (!ord.length && aba !== 'regras') {
    return { ...kit.msg(kit.painel('promocao', [
      ...kit.cabecalho('promocao', 'Promoção Automática', 'Todo dia às 12h o bot confere quem bateu as metas do cargo e pede a aprovação da liderança. Nunca promove sozinho.'),
      kit.sep(),
      kit.texto('### Comece pela primeira regra\nExemplo: **Soldado → Cabo** com 20 h de ponto e 500 de farm no mês, sem suspensão.\n-# Depois escolha o canal das sugestões e ligue. A escada da facção aparece aqui sozinha.'),
      kit.linha(
        kit.botao({ id: 'promocao:nova', rotulo: 'Criar primeira regra', estilo: 'sucesso', emoji: 'adicionar' }),
        kit.botao({ id: 'promocao:aba:regras', rotulo: 'Ajustes', emoji: { name: '⚙️' } }),
        kit.botao({ id: 'qg:home', rotulo: 'Central', emoji: 'voltar' }),
      ),
    ]), { efemero: true }), attachments: [] };
  }

  if (aba === 'escada') {
    const e = await escada(ctx.guild, cfg);
    contas.quase = e.quase;
    const pend = await db.rows(`SELECT id, user_id, cargo_para_id, canal_id, mensagem_id FROM promo_sugestoes
      WHERE guild_id = $1 AND status = 'pendente' ORDER BY criado_em LIMIT 6`, [ctx.gid]);
    const avisoCfg = !c.canal_id ? '\n-# ⚠️ Falta escolher o **canal das sugestões** (aba Regras › Configurar).' : !c.ativo ? '\n-# ⚠️ Está **desligado**: a conferência das 12h não roda. Ligue na aba Regras.' : '';
    return {
      ...kit.msg(kit.painel('promocao', [
        e.png ? kit.galeria('attachment://escada.jpg') : kit.galeria(T.banner('promocao')),
        e.png ? null : kit.texto(`## ${T.e('promocao')} Promoção Automática\n${e.degraus.map(g => `**${g.nome}** • ${g.membros} membros${g.prontos.length ? ` • ✅ ${g.prontos.length} prontos` : ''}${g.quase.length ? ` • 🔥 ${g.quase.length} quase lá` : ''}`).join('\n')}`),
        abas('escada', contas),
        kit.sep(),
        kit.texto(statusLinha + avisoCfg),
        kit.texto(st.pend
          ? `**Aguardando sua decisão • ${st.pend}**\n${pend.map(s => `${kit.selo('verde')} <@${s.user_id}> → <@&${s.cargo_para_id}>`).join('\n')}${st.pend > pend.length ? `\n-# e mais ${st.pend - pend.length}` : ''}`
          : e.prontos ? `**${e.prontos} ${e.prontos === 1 ? 'membro bateu' : 'membros bateram'} as metas** e ainda não ${e.prontos === 1 ? 'recebeu' : 'receberam'} card.\n-# Use "Conferir agora" ou espere a conferência das 12h.`
            : `-# Ninguém aguardando decisão. ⬆️ **${st.prom}** promovidos nos últimos 30 dias.`),
        kit.linha(
          st.pend ? kit.botao({ id: 'promocao:pendentes', rotulo: st.pend === 1 ? 'Revisar o pronto' : `Revisar os ${st.pend} prontos`, estilo: 'sucesso', emoji: 'promocao' }) : null,
          kit.botao({ id: 'promocao:verificar', rotulo: 'Conferir agora', estilo: st.pend ? 'secundario' : 'sucesso', emoji: 'atualizar', desativado: !c.canal_id }),
          kit.botao({ id: 'promocao:nova', rotulo: 'Nova regra', estilo: 'primario', emoji: 'adicionar', desativado: ord.length >= LIMITES.regras }),
          kit.botao({ id: 'qg:home', emoji: 'voltar' }),
        ),
      ]), { efemero: true }),
      ...(e.png ? { files: [{ attachment: e.png, name: 'escada.jpg' }] } : { attachments: [] }),
    };
  }

  if (aba === 'quase') return { ...(await quemPerto(ctx, contas)), attachments: [] };

  if (aba === 'historico') {
    const h = await db.rows(`SELECT user_id, cargo_para_id, status, decidido_por, decidido_em, motivo FROM promo_sugestoes
      WHERE guild_id = $1 AND status IN ('promovido', 'adiado', 'recusado') AND decidido_em IS NOT NULL ORDER BY decidido_em DESC LIMIT 12`, [ctx.gid]);
    const ic = { promovido: '⬆️', adiado: '⏸️', recusado: '⛔' };
    return { ...kit.msg(kit.painel('promocao', [
      kit.texto(`## 🗂️ Histórico de decisões\n⬆️ **${st.prom}** promovidos nos últimos 30 dias`),
      abas('historico', contas),
      kit.sep(),
      kit.texto(h.length ? h.map(x => `${ic[x.status]} <@${x.user_id}> → <@&${x.cargo_para_id}> • ${STATUS[x.status].t.toLowerCase()} por <@${x.decidido_por}> ${ts(x.decidido_em, 'R')}${x.motivo ? `\n-# “${x.motivo.slice(0, 120)}”` : ''}`).join('\n') : '-# Nenhuma decisão ainda.'),
      kit.linha(kit.botao({ id: 'qg:home', rotulo: 'Central', emoji: 'voltar' })),
    ]), { efemero: true }), attachments: [] };
  }

  // aba "regras": ajustes + lista de regras
  return { ...kit.msg(kit.painel('promocao', [
    kit.texto(`## ${T.e('promocao')} Regras e ajustes`),
    abas('regras', contas),
    kit.sep(),
    kit.texto([
      statusLinha,
      kit.campo('Quem aprova', c.cargo_aprovador_id ? `${kit.cargo(c.cargo_aprovador_id)} e a administração` : '`só a administração`'),
      kit.campo('Cargo anterior', c.remover_anterior ? 'retirado na promoção' : 'mantido junto do novo'),
    ].join('\n')),
    kit.sep(),
    kit.texto(ord.length
      ? `### Regras • ${ord.length}/${LIMITES.regras}\n${ord.map((r, i) => `\`${i + 1}\` <@&${r.cargo_de_id}> → <@&${r.cargo_para_id}>\n-# ${resumoRegra(r)}`).join('\n')}`
      : '### Regras\n-# Nenhuma regra ainda. Exemplo: **Soldado → Cabo** com 20 h de ponto e 500 de farm no mês, sem suspensão.'),
    ord.length ? kit.linha(kit.menu({ id: 'promocao:regra', placeholder: 'Abrir regra…', opcoes: ord.map((r, i) => ({
      rotulo: `${i + 1}. ${nomeCargo(ctx.guild, r.cargo_de_id)} → ${nomeCargo(ctx.guild, r.cargo_para_id)}`, valor: String(r.id), emoji: 'promocao',
    })) })) : null,
    kit.linha(kit.menu({ id: 'promocao:config', placeholder: 'Configurar…', opcoes: [
      { rotulo: 'Canal das sugestões (liderança)', valor: 'canal_id', emoji: 'canal' },
      { rotulo: 'Cargo que pode aprovar', valor: 'cargo_aprovador_id', emoji: 'cargo' },
      { rotulo: 'Canal do anúncio público', valor: 'canal_anuncio_id', emoji: 'publicar', descricao: 'Comemora cada promoção para a facção' },
      { rotulo: c.remover_anterior ? 'Manter o cargo anterior' : 'Retirar o cargo anterior', valor: 'remover_anterior', emoji: 'atualizar' },
    ] })),
    nav.voltar([
      kit.botao({ id: 'promocao:nova', rotulo: 'Nova regra', estilo: 'sucesso', emoji: 'adicionar', desativado: ord.length >= LIMITES.regras }),
      kit.botao({ id: 'promocao:alternar', rotulo: c.ativo ? 'Desligar' : 'Ligar', estilo: c.ativo ? 'perigo' : 'sucesso' }),
    ]),
  ]), { efemero: true }), attachments: [] };
}

// Lista dos pendentes com atalho para cada card no canal da liderança
async function pendentes(ctx) {
  const lista = await db.rows(`SELECT id, user_id, cargo_de_id, cargo_para_id, canal_id, mensagem_id, criado_em FROM promo_sugestoes
    WHERE guild_id = $1 AND status = 'pendente' ORDER BY criado_em LIMIT 10`, [ctx.gid]);
  const links = lista.map((s, i) => (linkMsg(ctx.gid, s) ? kit.botao({ url: linkMsg(ctx.gid, s), rotulo: `${i + 1}. Abrir card` }) : null)).filter(Boolean);
  return { ...kit.msg(kit.painel('promocao', [
    kit.texto(`## ${T.e('promocao')} Prontos para subir • ${lista.length}`),
    kit.texto(lista.length
      ? lista.map((s, i) => `\`${i + 1}\` <@${s.user_id}> <@&${s.cargo_de_id}> → <@&${s.cargo_para_id}> • ${ts(s.criado_em, 'R')}`).join('\n') + '\n-# Promover, adiar ou recusar é no card de cada um, no canal da liderança.'
      : '-# Ninguém aguardando decisão agora.'),
    links.length ? kit.linha(links.slice(0, 5)) : null,
    links.length > 5 ? kit.linha(links.slice(5, 10)) : null,
    kit.linha(kit.botao({ id: 'promocao:aba:escada', rotulo: 'Voltar', emoji: 'voltar' })),
  ]), { efemero: true }), attachments: [] };
}

const nomeMembro = (m) => m.displayName || m.user?.username || m.id;

async function telaRegra(ctx, id) {
  const r = await db.one('SELECT * FROM promo_regras WHERE id = $1 AND guild_id = $2', [+id || 0, ctx.gid]);
  if (!r) return painel(ctx);
  const lista = (await candidatos(ctx.guild, await regrasDe(ctx.gid), { regraId: r.id })).sort((a, b) => b.av.pct - a.av.pct);
  const prontos = lista.filter(x => x.av.ok).length;
  return kit.msg(kit.painel('promocao', [
    kit.texto(`## ${T.e('promocao')} <@&${r.cargo_de_id}> → <@&${r.cargo_para_id}>\n${resumoRegra(r)}`),
    kit.sep(),
    kit.texto(lista.length
      ? `### Mais perto de subir • ${prontos} de ${lista.length} já bateram\n${lista.slice(0, 8).map(x => `${x.av.ok ? '✅' : '▫️'} <@${x.m.id}> ${kit.barra(Math.round(x.av.pct * 100), 100, 8)}`).join('\n')}`
      : '-# Ninguém com esse cargo agora.'),
    nav.voltarModulo('promocao', [
      kit.botao({ id: `promocao:editar:${r.id}`, rotulo: 'Editar metas', emoji: 'editar' }),
      kit.botao({ id: `promocao:remover:${r.id}`, rotulo: 'Remover regra', estilo: 'perigo', emoji: 'remover' }),
    ]),
  ]));
}

function modalRegra(de, para, r = {}) {
  const num = (v) => (v ? String(v) : '');
  return kit.modal({ id: `promocao:salvar:${de}:${para}`, titulo: 'Metas para a promoção', campos: [
    kit.campoTexto({ id: 'horas', rotulo: 'Horas de ponto em 30 dias', max: 4, obrigatorio: false, valor: num(r.horas_min), placeholder: 'Ex.: 20 (vazio = não conta)' }),
    kit.campoTexto({ id: 'farm', rotulo: 'Farm validado em 30 dias', max: 9, obrigatorio: false, valor: num(r.farm_min), placeholder: 'Ex.: 500 (vazio = não conta)' }),
    kit.campoTexto({ id: 'nivel', rotulo: 'Nível de XP mínimo', max: 3, obrigatorio: false, valor: num(r.nivel_min), placeholder: 'Ex.: 5 (vazio = não conta)' }),
    kit.campoTexto({ id: 'dias', rotulo: 'Dias mínimos no servidor', max: 4, obrigatorio: false, valor: num(r.dias_min), placeholder: 'Ex.: 15 (vazio = não conta)' }),
    kit.campoEscolha({ id: 'conduta', rotulo: 'Conduta', opcoes: Object.entries(CONDUTA).map(([v, c]) => ({ valor: v, rotulo: c.longo, padrao: v === (r.conduta || 'limpa') })) }),
  ] });
}

async function quemPerto(ctx, contas = {}) {
  const lista = await candidatos(ctx.guild, await regrasDe(ctx.gid));
  const prontos = lista.filter(x => x.av.ok);
  const quase = lista.filter(x => !x.av.ok && x.av.pct >= LIMITES.quaseLa).sort((a, b) => b.av.pct - a.av.pct);
  const bloq = await bloqueios(ctx.gid);
  const fmt = (x) => `• <@${x.m.id}> → <@&${x.r.cargo_para_id}>`;
  return kit.msg(kit.painel('promocao', [
    kit.texto(`## 🔎 Quem está perto (nada foi enviado)\n**${lista.length}** membros com regra de promoção`),
    abas('quase', { ...contas, quase: quase.length }),
    kit.texto(`**✅ Bateram as metas: ${prontos.length}**\n${prontos.slice(0, 15).map(x => `${fmt(x)}${bloq.has(x.m.id) ? ' • *já aguardando decisão*' : ''}`).join('\n') || '-# ninguém'}`),
    kit.texto(`**🔥 Quase lá (${Math.round(LIMITES.quaseLa * 100)}% ou mais): ${quase.length}**\n${quase.slice(0, 15).map(x => `${fmt(x)} • ${Math.round(x.av.pct * 100)}%`).join('\n') || '-# ninguém'}\n-# Dica: cobre quem está quase lá. Cada membro vê o próprio progresso no **/perfil**.`),
    kit.linha(kit.botao({ id: 'promocao:verificar', rotulo: 'Enviar sugestões agora', estilo: 'sucesso', emoji: 'publicar', desativado: !prontos.length }), kit.botao({ id: 'qg:home', rotulo: 'Central', emoji: 'voltar' })),
  ]));
}

async function podeAprovar(ctx) {
  const c = await conf(ctx.gid);
  return perms.ehAdmin(ctx.membro, ctx.guild, ctx.uid) || perms.temCargo(ctx.membro, c.cargo_aprovador_id);
}

// ---------------------------------------------------------------- decisões
async function promover(ctx, id) {
  const s = await db.one(`UPDATE promo_sugestoes SET status = 'promovido', decidido_por = $3, decidido_em = NOW()
    WHERE id = $1 AND guild_id = $2 AND status = 'pendente' RETURNING *`, [+id || 0, ctx.gid, ctx.uid]);
  if (!s) return ctx.erro('Essa sugestão já foi decidida por outra pessoa.');
  const [c, cfg] = await Promise.all([conf(ctx.gid), ctx.cfg()]);
  const m = await dc.membro(ctx.guild, s.user_id);
  if (!m) {
    await db.query("UPDATE promo_sugestoes SET status = 'expirado' WHERE id = $1", [s.id]);
    return ctx.atualizar(cardSugestao({ ...s, status: 'expirado' }, null, { decisao: '-# O membro não está mais no servidor.' }));
  }
  const ok = await m.roles.add(s.cargo_para_id, `KodaFive • promoção #${s.id} aprovada por ${ctx.i.user.tag || ctx.uid}`).then(() => true).catch(() => false);
  if (!ok) {
    await db.query("UPDATE promo_sugestoes SET status = 'pendente', decidido_por = NULL, decidido_em = NULL WHERE id = $1", [s.id]);
    return ctx.erro('Não consegui entregar o cargo novo. O cargo do KodaFive precisa ficar **acima** dele na lista de cargos do servidor.');
  }
  const avisos = [];
  if (c.remover_anterior && m.roles.cache.has(s.cargo_de_id)) {
    await m.roles.remove(s.cargo_de_id, `KodaFive • promoção #${s.id}`).catch(() => avisos.push('não consegui retirar o cargo anterior'));
  }
  await require('./tags').aplicar(m).catch(() => null); // prefixo do cargo novo no apelido
  const cargo = nomeCargo(ctx.guild, s.cargo_para_id);
  const faccao = cfg.nome_faccao && cfg.nome_faccao !== 'Nossa Facção' ? cfg.nome_faccao : ctx.guild.name;
  dc.dm(m.user, cardParabens(cargo, faccao));
  if (c.canal_anuncio_id) dc.enviar(ctx.client, c.canal_anuncio_id, cardAnuncio(s, m.user, faccao));
  esquecerEscada(ctx.gid);
  cfgRepo.auditar(ctx.gid, ctx.uid, 'promocao.promover', `${s.user_id} → ${s.cargo_para_id}`);
  return ctx.atualizar(cardSugestao(s, m.user, { decisao: `✅ **Promovido** por <@${ctx.uid}> ${ts(new Date(), 'R')}${avisos.length ? `\n-# ⚠️ ${avisos.join(' • ')}` : ''}` }));
}

// DM para quem subiu
function cardParabens(cargo, faccao) {
  return kit.msg(kit.painel('promocao', [
    kit.texto(`## ${T.e('promocao')} Você foi promovido!\nAgora você é **${cargo}** na **${faccao}**. O trabalho foi reconhecido, continue assim.`),
    kit.rodape(),
  ], { cor: 0x10B981 }));
}

// Anúncio público no canal escolhido
function cardAnuncio(s, user, faccao) {
  return kit.msg(kit.painel('promocao', [
    kit.secao([`## 🎖️ Promoção na ${faccao}`, `<@${s.user_id}> subiu para <@&${s.cargo_para_id}>!\n-# Metas batidas: ${(s.metricas?.itens || []).map(i => `${i.e} ${kit.num(i.atual)}${i.un || ''}`).join(' • ') || 'reconhecimento da liderança'}`],
      kit.thumb(user?.displayAvatarURL?.({ size: 256 }) || T.asset('logo/kodafive-icone.png'))),
    kit.rodape('promoção por mérito'),
  ], { cor: 0x10B981 }), { mencoes: { users: [s.user_id] } });
}

async function fecharCard(client, s, decisao) {
  if (!s.canal_id || !s.mensagem_id) return;
  const canal = await dc.canal(client, s.canal_id);
  const msg = await canal?.messages?.fetch(s.mensagem_id).catch(() => null);
  if (msg) await msg.edit(cardSugestao(s, null, { decisao })).catch(() => null);
}

// ---------------------------------------------------------------- módulo
const vip = (run, extra = {}) => ({ vip: true, ...extra, run });

module.exports = {
  nome: 'promocao',
  painel, verificar, progresso, progressoDados, oQueFalta, avaliar, cardSugestao, cardAnuncio, cardParabens, linhasAvaliacao, LIMITES, esquecerEscada, CONDUTA,
  rotas: {
    // ---- painel (administração, Premium)
    aba: vip(async (ctx, [aba]) => ctx.atualizar(await painel(ctx, aba))),
    pendentes: vip(async (ctx) => ctx.atualizar(await pendentes(ctx))),
    alternar: vip(async (ctx) => {
      const c = await conf(ctx.gid);
      if (!c.ativo && !c.canal_id) return ctx.erro('Escolha primeiro o canal das sugestões em **Configurar…**.');
      await salvarConf(ctx.gid, { ativo: !c.ativo });
      cfgRepo.auditar(ctx.gid, ctx.uid, 'promocao.alternar', String(!c.ativo));
      esquecerEscada(ctx.gid); return ctx.atualizar(await painel(ctx, 'regras'));
    }),
    config: vip(async (ctx) => {
      const campo = ctx.valores[0];
      if (campo === 'remover_anterior') {
        const c = await conf(ctx.gid);
        await salvarConf(ctx.gid, { remover_anterior: !c.remover_anterior });
        esquecerEscada(ctx.gid); return ctx.atualizar(await painel(ctx, 'regras'));
      }
      const ehCargo = campo === 'cargo_aprovador_id';
      const titulos = { canal_id: 'Canal das sugestões', cargo_aprovador_id: 'Cargo que pode aprovar', canal_anuncio_id: 'Canal do anúncio público' };
      if (!titulos[campo]) return ctx.atualizar(await painel(ctx, 'regras'));
      return ctx.atualizar(kit.msg(kit.painel('promocao', [
        kit.texto(`## ${titulos[campo]}${campo === 'canal_id' ? '\n-# De preferência um canal só da liderança.' : ''}`),
        kit.linha(ehCargo ? kit.menuCargo({ id: `promocao:salvar_cfg:${campo}` }) : kit.menuCanal({ id: `promocao:salvar_cfg:${campo}` })),
        nav.voltarModulo('promocao', campo === 'canal_id' ? [] : [kit.botao({ id: `promocao:limpar:${campo}`, rotulo: campo === 'canal_anuncio_id' ? 'Desligar anúncio' : 'Só a administração', estilo: 'perigo' })]),
      ])));
    }),
    salvar_cfg: vip(async (ctx, [campo]) => {
      await salvarConf(ctx.gid, { [campo]: ctx.valores[0] || null });
      cfgRepo.auditar(ctx.gid, ctx.uid, `promocao.${campo}`, ctx.valores[0]);
      esquecerEscada(ctx.gid); return ctx.atualizar(await painel(ctx, 'regras'));
    }),
    limpar: vip(async (ctx, [campo]) => {
      if (['cargo_aprovador_id', 'canal_anuncio_id'].includes(campo)) await salvarConf(ctx.gid, { [campo]: null });
      esquecerEscada(ctx.gid); return ctx.atualizar(await painel(ctx, 'regras'));
    }),
    nova: vip((ctx) => ctx.atualizar(kit.msg(kit.painel('promocao', [
      kit.texto('## Nova regra • passo 1 de 3\nEscolha o **cargo atual**: quem tem esse cargo será avaliado.'),
      kit.linha(kit.menuCargo({ id: 'promocao:nova_de', placeholder: 'Cargo atual (ex.: Soldado)' })),
      nav.voltarModulo('promocao'),
    ])))),
    nova_de: vip((ctx) => ctx.atualizar(kit.msg(kit.painel('promocao', [
      kit.texto(`## Nova regra • passo 2 de 3\nQuem tem <@&${ctx.valores[0]}> sobe para qual cargo?`),
      kit.linha(kit.menuCargo({ id: `promocao:nova_para:${ctx.valores[0]}`, placeholder: 'Cargo novo (ex.: Cabo)' })),
      nav.voltarModulo('promocao'),
    ])))),
    nova_para: vip(async (ctx, [de]) => {
      const para = ctx.valores[0];
      if (para === de) return ctx.erro('O cargo novo precisa ser diferente do atual.');
      if (para === ctx.gid || de === ctx.gid) return ctx.erro('O cargo @everyone não pode ser usado.');
      const ja = await db.one('SELECT id FROM promo_regras WHERE guild_id = $1 AND cargo_de_id = $2', [ctx.gid, de]);
      return ctx.modal(modalRegra(de, para, ja ? await db.one('SELECT * FROM promo_regras WHERE id = $1', [ja.id]) : {}));
    }, { abreModal: true }),
    salvar: vip(async (ctx, [de, para]) => {
      const n = (k) => Math.max(0, Math.min(1_000_000_000, parseInt(ctx.campo(k).replace(/\D/g, ''), 10) || 0));
      const r = { horas: Math.min(720, n('horas')), farm: n('farm'), nivel: Math.min(500, n('nivel')), dias: Math.min(3650, n('dias')) };
      const conduta = CONDUTA[ctx.escolha('conduta')] ? ctx.escolha('conduta') : 'limpa';
      if (!r.horas && !r.farm && !r.nivel && !r.dias) return ctx.erro('Defina pelo menos uma meta (horas, farm, nível ou dias no servidor).');
      const total = await db.one('SELECT COUNT(*)::int AS n FROM promo_regras WHERE guild_id = $1 AND cargo_de_id <> $2', [ctx.gid, de]);
      if (total.n >= LIMITES.regras) return ctx.erro(`Limite de ${LIMITES.regras} regras atingido.`);
      await db.query(`INSERT INTO promo_regras (guild_id, cargo_de_id, cargo_para_id, horas_min, farm_min, nivel_min, dias_min, conduta)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT (guild_id, cargo_de_id) DO UPDATE
        SET cargo_para_id = $3, horas_min = $4, farm_min = $5, nivel_min = $6, dias_min = $7, conduta = $8`,
      [ctx.gid, de, para, r.horas, r.farm, r.nivel, r.dias, conduta]);
      cfgRepo.auditar(ctx.gid, ctx.uid, 'promocao.regra', `${de} → ${para}`);
      esquecerEscada(ctx.gid); return ctx.atualizar(await painel(ctx, 'regras'));
    }),
    regra: vip(async (ctx) => { await ctx.adiar('update'); return ctx.atualizar(await telaRegra(ctx, ctx.valores[0])); }),
    editar: vip(async (ctx, [id]) => {
      const r = await db.one('SELECT * FROM promo_regras WHERE id = $1 AND guild_id = $2', [+id || 0, ctx.gid]);
      if (!r) return ctx.erro('Essa regra não existe mais.');
      return ctx.modal(modalRegra(r.cargo_de_id, r.cargo_para_id, r));
    }, { abreModal: true }),
    remover: vip(async (ctx, [id]) => {
      await db.query('DELETE FROM promo_regras WHERE id = $1 AND guild_id = $2', [+id || 0, ctx.gid]);
      cfgRepo.auditar(ctx.gid, ctx.uid, 'promocao.remover_regra', id);
      esquecerEscada(ctx.gid); return ctx.atualizar(await painel(ctx, 'regras'));
    }),
    simular: vip(async (ctx) => { await ctx.adiar('update'); return ctx.atualizar(await quemPerto(ctx)); }),
    verificar: vip(async (ctx) => {
      await ctx.adiar('update');
      const r = await verificar(ctx.client, ctx.guild);
      if (r.erro) return ctx.erro(r.erro);
      cfgRepo.auditar(ctx.gid, ctx.uid, 'promocao.verificar', `${r.enviados}`);
      esquecerEscada(ctx.gid); await ctx.atualizar(await painel(ctx, 'escada'));
      const c = await conf(ctx.gid);
      return ctx.ok(r.enviados
        ? `**${r.enviados}** ${r.enviados === 1 ? 'sugestão enviada' : 'sugestões enviadas'} para <#${c.canal_id}>.${r.restantes ? `\n-# Mais ${r.restantes} ficam para a próxima conferência (limite de ${LIMITES.cardsPorDia} por vez).` : ''}`
        : 'Ninguém novo bateu as metas agora. Quem já tem sugestão aguardando não recebe outra.');
    }),

    // ---- decisões no card (liderança; funcionam mesmo se o Premium vencer)
    promover: {
      perm: 'publico',
      run: async (ctx, [id]) => ((await podeAprovar(ctx)) ? promover(ctx, id) : ctx.erro('Só a liderança que aprova promoções pode decidir.', { titulo: 'Acesso restrito' })),
    },
    adiar: {
      perm: 'publico',
      run: async (ctx, [id]) => {
        if (!(await podeAprovar(ctx))) return ctx.erro('Só a liderança que aprova promoções pode decidir.', { titulo: 'Acesso restrito' });
        const s = await db.one(`UPDATE promo_sugestoes SET status = 'adiado', decidido_por = $3, decidido_em = NOW(), adiado_ate = NOW() + make_interval(days => $4)
          WHERE id = $1 AND guild_id = $2 AND status = 'pendente' RETURNING *`, [+id || 0, ctx.gid, ctx.uid, LIMITES.adiarDias]);
        if (!s) return ctx.erro('Essa sugestão já foi decidida por outra pessoa.');
        esquecerEscada(ctx.gid);
        cfgRepo.auditar(ctx.gid, ctx.uid, 'promocao.adiar', s.user_id);
        const m = await dc.membro(ctx.guild, s.user_id);
        return ctx.atualizar(cardSugestao(s, m?.user, { decisao: `⏸️ **Adiado** por <@${ctx.uid}> • volta a ser avaliado ${ts(s.adiado_ate, 'R')}` }));
      },
    },
    recusar: {
      perm: 'publico', abreModal: true,
      run: async (ctx, [id]) => {
        if (!(await podeAprovar(ctx))) return ctx.erro('Só a liderança que aprova promoções pode decidir.', { titulo: 'Acesso restrito' });
        return ctx.modal(kit.modal({ id: `promocao:recusar_ok:${id}`, titulo: 'Recusar promoção', campos: [
          kit.campoTexto({ id: 'motivo', rotulo: 'Motivo (fica no registro)', longo: true, obrigatorio: false, max: 300 }),
        ] }));
      },
    },
    recusar_ok: {
      perm: 'publico',
      run: async (ctx, [id]) => {
        if (!(await podeAprovar(ctx))) return ctx.erro('Só a liderança que aprova promoções pode decidir.', { titulo: 'Acesso restrito' });
        const motivo = ctx.campo('motivo').slice(0, 300) || null;
        const s = await db.one(`UPDATE promo_sugestoes SET status = 'recusado', decidido_por = $3, decidido_em = NOW(), motivo = $4
          WHERE id = $1 AND guild_id = $2 AND status = 'pendente' RETURNING *`, [+id || 0, ctx.gid, ctx.uid, motivo]);
        if (!s) return ctx.erro('Essa sugestão já foi decidida por outra pessoa.');
        esquecerEscada(ctx.gid);
        cfgRepo.auditar(ctx.gid, ctx.uid, 'promocao.recusar', s.user_id);
        const m = await dc.membro(ctx.guild, s.user_id);
        return ctx.atualizar(cardSugestao(s, m?.user, { decisao: `⛔ **Recusado** por <@${ctx.uid}>${motivo ? `\n**Motivo:** ${motivo}` : ''}\n-# Não volta a ser sugerido para esse cargo por ${LIMITES.recusaDias} dias.` }));
      },
    },
  },
  eventos: {
    // membro saiu: encerra a sugestão pendente para o card não ficar esperando à toa
    guildMemberRemove: async (m) => {
      const s = await db.one("UPDATE promo_sugestoes SET status = 'expirado', decidido_em = NOW() WHERE guild_id = $1 AND user_id = $2 AND status = 'pendente' RETURNING *", [m.guild.id, m.id]);
      if (s) await fecharCard(m.client, s, '-# O membro saiu do servidor.');
    },
  },
  agendas: [{
    nome: 'diaria', quando: (p) => p.hora === 12 && p.minuto === 0,
    run: async (client) => {
      const lista = await db.rows('SELECT guild_id FROM promo_config WHERE ativo = true');
      const validos = [];
      for (const l of lista) {
        const g = client.guilds.cache.get(l.guild_id);
        if (g && await cfgRepo.premium(await cfgRepo.obter(l.guild_id))) validos.push(g);
      }
      await emLotes(validos, (g) => verificar(client, g), { lote: 2, pausa: 3000 });
    },
  }],
};
