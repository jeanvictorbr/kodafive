// Painel do desenvolvedor (/dev), a "Ponte de Comando": visão geral em imagem, frota de servidores,
// Premium (vencimentos e quem não renovou), uso dos módulos, saúde do sistema, chaves e backup.
const crypto = require('crypto');
const { SlashCommandBuilder, InteractionContextType } = require('discord.js');
const db = require('../core/db');
const kit = require('../ui/kit');
const nav = require('../ui/nav');
const T = require('../ui/theme');
const cfgRepo = require('../repo/config');
const paineis = require('../ui/paineis');
const { topoVivo } = require('../ui/topo');
const uso = require('../core/uso');
const { env } = require('../core/env');
const { ts, duracao, hojeBR, DIA_MS } = require('../core/time');
const { webhook } = require('../core/log');
const { criarCache } = require('../core/cache');

const COR = '#0EA5E9';
const imagens = criarCache({ ttl: 60_000, max: 10 });

const ALFABETO = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // sem 0/O/1/I
function gerarChave() {
  const b = crypto.randomBytes(15);
  const s = [...b].map(x => ALFABETO[x % ALFABETO.length]).join('');
  return `KODA-${s.slice(0, 5)}-${s.slice(5, 10)}-${s.slice(10, 15)}`;
}

// ---------------------------------------------------------------- dados
const diaBR = (atras) => hojeBR(new Date(Date.now() - atras * DIA_MS));
const nomeMod = (m) => `${T.MODULOS[m]?.e || '▫️'} ${T.MODULOS[m]?.nome || m}`;
const pct = (a, b) => (b ? Math.round((a / b) * 100) : 0);

async function serieUso(dias) {
  const rows = await db.rows(`SELECT to_char(dia, 'YYYY-MM-DD') AS d, SUM(usos)::int AS v FROM uso_modulos WHERE dia >= $1::date GROUP BY dia`, [diaBR(dias - 1)]);
  const m = new Map(rows.map(r => [r.d, r.v]));
  return Array.from({ length: dias }, (_, i) => {
    const d = diaBR(dias - 1 - i);
    return { d, rotulo: `${d.slice(8, 10)}/${d.slice(5, 7)}`, v: m.get(d) || 0 };
  });
}

async function usoModulos(dias) {
  return db.rows(`SELECT modulo, SUM(usos)::int AS usos, COUNT(DISTINCT guild_id)::int AS servidores FROM uso_modulos
    WHERE dia >= $1::date AND modulo NOT IN ('dev', 'lab') GROUP BY modulo ORDER BY usos DESC`, [diaBR(dias - 1)]);
}

// por servidor: usos no período e último dia de uso
async function usoServidores(dias) {
  const rows = await db.rows(`SELECT guild_id, SUM(usos)::int AS usos, to_char(MAX(dia), 'YYYY-MM-DD') AS ultimo FROM uso_modulos
    WHERE dia >= $1::date GROUP BY guild_id`, [diaBR(dias - 1)]);
  return new Map(rows.map(r => [r.guild_id, r]));
}

async function premiumResumo() {
  return db.one(`SELECT
    COUNT(*) FILTER (WHERE is_vip AND (vip_expira_em IS NULL OR vip_expira_em > NOW()))::int AS ativos,
    COUNT(*) FILTER (WHERE is_vip AND vip_expira_em IS NULL)::int AS vitalicios,
    COUNT(*) FILTER (WHERE is_vip AND vip_origem = 'doacao' AND (vip_expira_em IS NULL OR vip_expira_em > NOW()))::int AS doados,
    COUNT(*) FILTER (WHERE is_vip AND vip_expira_em BETWEEN NOW() AND NOW() + INTERVAL '7 days')::int AS vencem7,
    COUNT(*) FILTER (WHERE NOT is_vip AND vip_expira_em BETWEEN NOW() - INTERVAL '30 days' AND NOW())::int AS perdidos30
    FROM server_config`);
}

async function movimento(dias) {
  return db.one(`SELECT
    COUNT(*) FILTER (WHERE entrou_em > NOW() - make_interval(days => $1) AND saiu_em IS NULL)::int AS entraram,
    COUNT(*) FILTER (WHERE saiu_em > NOW() - make_interval(days => $1))::int AS sairam
    FROM servidores_hist`, [dias]);
}

const nomeServidor = (client, gid, reserva) => client.guilds.cache.get(gid)?.name || reserva || `servidor ${gid}`;

// Imagem com cache curto (mesmos números = mesma imagem) e reserva em texto quando não sai
async function imagem(tipo, dados, nome) {
  const chave = `dev:${tipo}:${crypto.createHash('sha1').update(JSON.stringify(dados)).digest('base64url').slice(0, 16)}`;
  let png = imagens.get(chave);
  if (!png) { png = await paineis[tipo](chave, dados); if (png) imagens.set(chave, png); }
  return png ? { item: kit.galeria(`attachment://${nome}`), anexo: { files: [{ attachment: png, name: nome }] } } : null;
}

// ---------------------------------------------------------------- navegação
const ABAS = [
  ['ponte', 'Ponte', '🛰️', 'dev:inicio'],
  ['frota', 'Frota', '🏠', 'dev:frota:membros:0'],
  ['premium', 'Premium', '💎', 'dev:premium'],
  ['modulos', 'Módulos', '📊', 'dev:modulos:30'],
  ['sistema', 'Sistema', '🧠', 'dev:sistema'],
];
const abas = (atual) => kit.linha(...ABAS.map(([k, r, e, id]) => kit.botao({ id: `${id}:aba`, rotulo: r, emoji: { name: e }, estilo: k === atual ? 'primario' : 'secundario' })));

const tela = (itens, anexo) => ({ ...kit.msg(kit.painel('dev', itens.filter(Boolean)), { efemero: true }), ...(anexo || {}) });

// ---------------------------------------------------------------- 🛰️ Ponte (visão geral)
async function inicio(ctx) {
  await uso.descarregar();
  const c = ctx.client;
  const router = require('../core/router');
  const [pr, keys, gratis, rede, mov7, serie, mods, srv7] = await Promise.all([
    premiumResumo(),
    db.one('SELECT COUNT(*) FILTER (WHERE NOT usada)::int AS livres, COUNT(*)::int AS total FROM vip_keys'),
    cfgRepo.global('modo_gratuito'),
    db.one(`SELECT (SELECT COUNT(*)::int FROM rede_membros WHERE ativo AND NOT bloqueado) AS faccoes,
      (SELECT COUNT(*)::int FROM rede_contestacoes WHERE status = 'pendente') AS pendentes`),
    movimento(7),
    serieUso(14),
    usoModulos(7),
    usoServidores(7),
  ]);
  const total = c.guilds.cache.size;
  const membros = c.guilds.cache.reduce((s, g) => s + (g.memberCount || 0), 0);
  const ativos7 = [...c.guilds.cache.keys()].filter(id => srv7.has(id)).length;
  const hoje = serie[serie.length - 1]?.v || 0;
  const ontem = serie[serie.length - 2]?.v || 0;
  const img = paineis.estado();
  const mem = process.memoryUsage();
  const ligado = ts(new Date(Date.now() - process.uptime() * 1000), 'R');

  const alertas = [
    pr.vencem7 ? `${kit.selo('amarelo')} **${pr.vencem7}** Premium vencem nos próximos 7 dias → aba **Premium**` : null,
    pr.perdidos30 ? `${kit.selo('vermelho')} **${pr.perdidos30}** servidores deixaram o Premium vencer nos últimos 30 dias` : null,
    rede.pendentes ? `${kit.selo('amarelo')} **${rede.pendentes}** contestações da Rede esperando você` : null,
    router.stats.erros ? `${kit.selo('vermelho')} **${router.stats.erros}** erros desde que o bot ligou → aba **Sistema**` : null,
    img.falhas || img.recusados ? `${kit.selo('amarelo')} Imagens: ${img.recusados} saíram em texto e ${img.falhas} falharam` : null,
    keys.livres < 3 ? `${kit.selo('amarelo')} Só **${keys.livres}** chaves Premium livres. Gere mais.` : null,
    mov7.sairam > mov7.entraram ? `${kit.selo('vermelho')} Saíram mais servidores do que entraram nesta semana (${mov7.sairam} x ${mov7.entraram})` : null,
  ].filter(Boolean);

  const dados = {
    cor: COR, semente: 'kodafive-dev', versao: `v${env.version}`,
    ping: c.ws.ping, ram: Math.round(mem.rss / 1048576), noAr: duracao(process.uptime() * 1000), alertas: alertas.length,
    kpis: [
      { rotulo: 'Servidores', valor: kit.num(total), sub: `+${mov7.entraram} / -${mov7.sairam} em 7 dias`, tom: mov7.sairam > mov7.entraram ? 'ruim' : null },
      { rotulo: 'Membros alcançados', valor: kit.num(membros), sub: `média de ${kit.num(Math.round(membros / Math.max(1, total)))} por servidor` },
      { rotulo: 'Premium ativos', valor: kit.num(pr.ativos), sub: `${pct(pr.ativos, total)}% • ${pr.vencem7} vencem em 7 dias`, tom: pr.vencem7 ? 'alerta' : 'ok' },
      { rotulo: 'Ativos em 7 dias', valor: kit.num(ativos7), sub: `${total - ativos7} servidores parados`, tom: ativos7 < total / 2 ? 'alerta' : null },
    ],
    serie: serie.map(s => ({ rotulo: s.rotulo, v: s.v })),
    modulos: mods.slice(0, 6).map(m => ({ nome: T.MODULOS[m.modulo]?.nome || m.modulo, v: m.usos, sub: `${m.servidores} serv.` })),
  };
  const im = await imagem('bordo', dados, 'ponte.jpg');

  return tela([
    im ? im.item : kit.texto([
      `## 🛰️ Ponte de Comando • KodaFive v${env.version}`,
      ...dados.kpis.map(k => `**${k.rotulo}:** ${k.valor} • ${k.sub}`),
    ].join('\n')),
    abas('ponte'),
    kit.sep(),
    kit.texto([
      `### 📡 Hoje`,
      `⚡ **${kit.num(hoje)}** interações (${hoje >= ontem ? '▲' : '▼'} ${kit.num(Math.abs(hoje - ontem))} x ontem) • 🏠 **${ativos7}** servidores ativos na semana`,
      `🔑 **${keys.livres}** chaves livres de ${keys.total} • 🌐 **${rede.faccoes}** facções na Rede • 🎁 Modo grátis ${gratis === 'true' ? '**ligado**' : 'desligado'}`,
      `🧠 ${dados.ram} MB • 📶 ${c.ws.ping} ms • ⏱️ ligado ${ligado} • 🖼️ ${kit.num(img.feitos)} imagens, ${img.naFila} na fila`,
    ].join('\n')),
    kit.sep(),
    kit.texto(alertas.length ? `### 🛎️ Alertas\n${alertas.join('\n')}` : `### 🛎️ Alertas\n${kit.selo('verde')} Nenhum alerta. Tudo em ordem.`),
    kit.sep(),
    kit.linha(
      kit.botao({ id: 'dev:chaves', rotulo: 'Gerar chaves', estilo: 'sucesso', emoji: { name: '🔑' } }),
      kit.botao({ id: 'dev:gratis', rotulo: gratis === 'true' ? 'Desligar modo grátis' : 'Ligar modo grátis', estilo: gratis === 'true' ? 'perigo' : 'secundario', emoji: { name: '🎁' } }),
      kit.botao({ id: 'rede:dev', rotulo: rede.pendentes ? `Rede (${rede.pendentes})` : 'Rede', estilo: rede.pendentes ? 'primario' : 'secundario', emoji: 'rede' }),
      kit.botao({ id: 'divulgar:inicio', rotulo: 'Divulgação', emoji: { name: '📣' } }),
      kit.botao({ id: 'dev:inicio', emoji: 'atualizar' }),
    ),
    kit.linha(
      kit.botao({ id: 'dev:exportar', rotulo: 'Exportar backup', emoji: { name: '📦' } }),
      kit.botao({ id: 'dev:importar', rotulo: 'Importar backup', emoji: { name: '📥' } }),
      kit.botao({ id: 'lab:inicio', rotulo: 'Laboratório', emoji: { name: '🧪' } }),
    ),
  ], im?.anexo);
}

// ---------------------------------------------------------------- 🏠 Frota (servidores)
const ORDENS = {
  membros: ['Mais membros', (a, b) => b.g.memberCount - a.g.memberCount],
  ativos: ['Mais ativos (30 dias)', (a, b) => (b.u?.usos || 0) - (a.u?.usos || 0)],
  novos: ['Entraram por último', (a, b) => (b.g.joinedTimestamp || 0) - (a.g.joinedTimestamp || 0)],
  parados: ['Parados há mais tempo', (a, b) => (a.u?.ultimo || '0').localeCompare(b.u?.ultimo || '0')],
  premium: ['Premium primeiro', (a, b) => (b.vip ? 1 : 0) - (a.vip ? 1 : 0) || b.g.memberCount - a.g.memberCount],
};

async function frota(ctx, pagina, ordem) {
  await uso.descarregar();
  if (!ORDENS[ordem]) ordem = 'membros';
  const [vips, u30, mov] = await Promise.all([
    db.rows('SELECT guild_id, vip_expira_em FROM server_config WHERE is_vip = true AND (vip_expira_em IS NULL OR vip_expira_em > NOW())'),
    usoServidores(30),
    movimento(30),
  ]);
  const vip = new Map(vips.map(v => [v.guild_id, v]));
  const lista = [...ctx.client.guilds.cache.values()].map(g => ({ g, u: u30.get(g.id), vip: vip.get(g.id) })).sort(ORDENS[ordem][1]);
  const ativos = lista.filter(x => x.u).length;
  const p = nav.paginar(lista, pagina, 8);
  const t = await topoVivo(null, 'dev', {
    kicker: 'PONTE DE COMANDO', titulo: 'Frota', sub: 'Todos os servidores com o KodaFive, uso nos últimos 30 dias e Premium.',
    kpis: [
      { rotulo: 'Servidores', valor: kit.num(lista.length) },
      { rotulo: 'Ativos em 30 dias', valor: `${ativos} (${pct(ativos, lista.length)}%)`, tom: ativos < lista.length / 2 ? 'alerta' : 'ok' },
      { rotulo: 'Entraram em 30 dias', valor: `+${mov.entraram}`, tom: 'ok' },
      { rotulo: 'Saíram em 30 dias', valor: `-${mov.sairam}`, tom: mov.sairam ? 'ruim' : null },
    ],
  });
  const linhaServ = (x) => {
    const uso30 = x.u ? `**${kit.num(x.u.usos)}** usos em 30 dias • último ${x.u.ultimo.slice(8, 10)}/${x.u.ultimo.slice(5, 7)}` : '💤 sem uso em 30 dias';
    const premium = x.vip ? (x.vip.vip_expira_em ? ` • 💎 até ${ts(x.vip.vip_expira_em, 'd')}` : ' • 💎 vitalício') : '';
    return `${x.vip ? '💎' : '▫️'} **${x.g.name}** • ${kit.num(x.g.memberCount)} membros\n-# ${uso30}${premium} • entrou ${x.g.joinedAt ? ts(x.g.joinedAt, 'R') : '—'}`;
  };
  return tela([
    ...t.itens,
    abas('frota'),
    kit.sep(),
    kit.texto(p.itens.map(linhaServ).join('\n') || '-# nenhum servidor'),
    kit.linha(kit.menu({ id: 'dev:frota_ordem', placeholder: 'Ordenar por…', opcoes: Object.entries(ORDENS).map(([k, [r]]) => ({ rotulo: r, valor: k, padrao: k === ordem })) })),
    p.itens.length ? kit.linha(kit.menu({ id: 'dev:servidor', placeholder: 'Abrir ficha do servidor…', opcoes: p.itens.map(x => ({ rotulo: x.g.name.slice(0, 100), valor: x.g.id, descricao: `${x.g.memberCount} membros${x.vip ? ' • Premium' : ''}` })) })) : null,
    nav.botoesPagina(`dev:frota:${ordem}`, p.pagina, p.total),
    kit.linha(
      kit.botao({ id: 'dev:saidas:0', rotulo: `Saíram do bot (${mov.sairam} em 30 dias)`, estilo: mov.sairam ? 'perigo' : 'secundario', emoji: { name: '🚪' } }),
      kit.botao({ id: `dev:frota:${ordem}:${p.pagina}`, emoji: 'atualizar' }),
    ),
  ], t.anexo);
}

async function saidas(ctx, pagina) {
  const lista = await db.rows(`SELECT h.guild_id, h.nome, h.membros, h.entrou_em, h.saiu_em, s.is_vip, s.vip_expira_em,
      (SELECT SUM(usos)::int FROM uso_modulos u WHERE u.guild_id = h.guild_id) AS usos
    FROM servidores_hist h LEFT JOIN server_config s ON s.guild_id = h.guild_id
    WHERE h.saiu_em IS NOT NULL ORDER BY h.saiu_em DESC LIMIT 100`);
  const p = nav.paginar(lista, pagina, 8);
  return tela([
    kit.texto(`## 🚪 Saíram do bot • ${lista.length}\n-# Os mais recentes primeiro. Use para entender por que estão indo embora.`),
    abas('frota'),
    kit.sep(),
    kit.texto(p.itens.map(s => {
      const ficou = s.entrou_em ? duracao(new Date(s.saiu_em) - new Date(s.entrou_em)) : '—';
      const tinha = s.vip_expira_em ? (new Date(s.vip_expira_em) > new Date(s.saiu_em) ? ' • 💎 saiu com Premium ativo' : ' • 💎 já teve Premium') : '';
      return `**${s.nome || s.guild_id}** • ${kit.num(s.membros)} membros\n-# saiu ${ts(s.saiu_em, 'R')} • ficou ${ficou} • ${kit.num(s.usos)} usos no total${tinha}`;
    }).join('\n') || '-# Nenhum servidor saiu desde que o histórico começou.'),
    nav.botoesPagina('dev:saidas', p.pagina, p.total),
    kit.linha(kit.botao({ id: 'dev:frota:membros:0', rotulo: 'Voltar à frota', emoji: 'voltar' })),
  ]);
}

async function servidor(ctx, gid) {
  await uso.descarregar();
  const g = ctx.client.guilds.cache.get(gid);
  const cfg = await cfgRepo.obter(gid);
  const ativo = cfg.is_vip && (!cfg.vip_expira_em || new Date(cfg.vip_expira_em) > new Date());
  const [mods, serie, ult] = await Promise.all([
    db.rows(`SELECT modulo, SUM(usos)::int AS usos FROM uso_modulos WHERE guild_id = $1 AND dia >= $2::date GROUP BY modulo ORDER BY usos DESC LIMIT 6`, [gid, diaBR(29)]),
    db.one(`SELECT COALESCE(SUM(usos), 0)::int AS total, COUNT(DISTINCT dia)::int AS dias FROM uso_modulos WHERE guild_id = $1 AND dia >= $2::date`, [gid, diaBR(29)]),
    db.rows('SELECT acao, user_id, criado_em FROM auditoria WHERE guild_id = $1 ORDER BY criado_em DESC LIMIT 5', [gid]),
  ]);
  return tela([
    kit.secao([`## ${g?.name || gid}`, `\`${gid}\` • ${kit.num(g?.memberCount)} membros • dono <@${g?.ownerId || '0'}>\n${ativo ? `💎 Premium ${cfg.vip_expira_em ? `até ${ts(cfg.vip_expira_em, 'f')}` : 'vitalício'} (${cfg.vip_origem || 'key'})` : '▫️ Essencial'} • entrou ${g?.joinedAt ? ts(g.joinedAt, 'R') : '—'}`],
      kit.thumb(g?.iconURL({ size: 128 }) || T.asset('logo/kodafive-icone.png'))),
    abas('frota'),
    kit.sep(),
    kit.texto([
      `### 📊 Últimos 30 dias`,
      `**${kit.num(serie.total)}** interações em **${serie.dias}** dias com uso`,
      mods.length ? mods.map(m => `${nomeMod(m.modulo)} • ${kit.num(m.usos)}`).join('\n') : '-# Nenhum uso registrado.',
    ].join('\n')),
    ult.length ? kit.texto(`### 📝 Últimas ações da administração\n${ult.map(a => `-# ${ts(a.criado_em, 'R')} • \`${a.acao}\` por <@${a.user_id}>`).join('\n')}`) : null,
    kit.sep(),
    kit.linha(kit.menu({ id: `dev:dar:${gid}`, placeholder: 'Dar Premium…', opcoes: [[7, '7 dias'], [30, '30 dias'], [90, '90 dias'], [365, '1 ano'], [0, 'Vitalício']].map(([d, r]) => ({ rotulo: r, valor: String(d) })) })),
    kit.linha(
      kit.botao({ id: `dev:tirar:${gid}`, rotulo: 'Remover Premium', estilo: 'perigo', desativado: !ativo }),
      kit.botao({ id: `dev:exportar_ok:${gid}`, rotulo: 'Backup deste servidor', emoji: { name: '📦' } }),
      kit.botao({ id: 'dev:frota:membros:0', rotulo: 'Voltar', emoji: 'voltar' }),
    ),
  ]);
}

// ---------------------------------------------------------------- 💎 Premium
async function premium(ctx, nota) {
  const c = ctx.client;
  const [pr, keys, vencendo, perdidos, ativacoes, gratis] = await Promise.all([
    premiumResumo(),
    db.one('SELECT COUNT(*) FILTER (WHERE NOT usada)::int AS livres, COUNT(*)::int AS total FROM vip_keys'),
    db.rows(`SELECT guild_id, vip_expira_em, vip_aviso_para = vip_expira_em AS avisado FROM server_config
      WHERE is_vip AND vip_expira_em BETWEEN NOW() AND NOW() + INTERVAL '7 days' ORDER BY vip_expira_em LIMIT 8`),
    db.rows(`SELECT s.guild_id, s.vip_expira_em, h.nome, h.saiu_em FROM server_config s LEFT JOIN servidores_hist h ON h.guild_id = s.guild_id
      WHERE NOT s.is_vip AND s.vip_expira_em BETWEEN NOW() - INTERVAL '30 days' AND NOW() ORDER BY s.vip_expira_em DESC LIMIT 8`),
    db.rows("SELECT guild_id, user_id, criado_em FROM auditoria WHERE acao = 'vip.ativar' ORDER BY criado_em DESC LIMIT 5"),
    cfgRepo.global('modo_gratuito'),
  ]);
  const total = c.guilds.cache.size;
  const t = await topoVivo(null, 'dev', {
    kicker: 'PONTE DE COMANDO', titulo: 'Premium', sub: `${pct(pr.ativos, total)}% dos servidores pagam. ${pr.vitalicios} vitalícios e ${pr.doados} doados.`,
    kpis: [
      { rotulo: 'Ativos', valor: kit.num(pr.ativos), tom: 'ok' },
      { rotulo: 'Vencem em 7 dias', valor: pr.vencem7, tom: pr.vencem7 ? 'alerta' : null },
      { rotulo: 'Não renovaram (30 dias)', valor: pr.perdidos30, tom: pr.perdidos30 ? 'ruim' : null },
      { rotulo: 'Chaves livres', valor: `${keys.livres}/${keys.total}`, tom: keys.livres < 3 ? 'alerta' : null },
    ],
  });
  return tela([
    ...t.itens,
    abas('premium'),
    nota ? kit.texto(nota) : null,
    kit.sep(),
    kit.texto(`### ⏳ Vencem nos próximos 7 dias\n${vencendo.map(v => `**${nomeServidor(c, v.guild_id)}** • vence ${ts(v.vip_expira_em, 'R')}${v.avisado ? ' • ✉️ dono avisado' : ''}`).join('\n') || '-# Nenhum.'}`),
    kit.texto(`### ❌ Venceram e não renovaram (30 dias)\n${perdidos.map(v => `**${nomeServidor(c, v.guild_id, v.nome)}** • venceu ${ts(v.vip_expira_em, 'R')}${v.saiu_em ? ' • 🚪 tirou o bot' : ''}`).join('\n') || '-# Nenhum.'}`),
    kit.texto(`### 🔑 Últimas ativações\n${ativacoes.map(a => `**${nomeServidor(c, a.guild_id)}** • <@${a.user_id}> • ${ts(a.criado_em, 'R')}`).join('\n') || '-# Nenhuma ainda.'}`),
    kit.sep(),
    kit.linha(
      kit.botao({ id: 'dev:chaves', rotulo: 'Gerar chaves', estilo: 'sucesso', emoji: { name: '🔑' } }),
      kit.botao({ id: 'dev:avisar_venc', rotulo: 'Avisar vencimentos agora', emoji: { name: '✉️' }, desativado: !pr.vencem7 }),
      kit.botao({ id: 'dev:gratis', rotulo: gratis === 'true' ? 'Desligar modo grátis' : 'Ligar modo grátis', estilo: gratis === 'true' ? 'perigo' : 'secundario', emoji: { name: '🎁' } }),
      kit.botao({ id: 'dev:frota:premium:0', rotulo: 'Ver na frota', emoji: { name: '🏠' } }),
      kit.botao({ id: 'dev:premium', emoji: 'atualizar' }),
    ),
    kit.texto('-# O dono de cada servidor recebe uma DM automática 3 dias antes de vencer, com botão para renovar.'),
  ], t.anexo);
}

// ---------------------------------------------------------------- 📊 Módulos
async function modulos(ctx, dias) {
  await uso.descarregar();
  if (![7, 30, 90].includes(dias)) dias = 30;
  const [mods, srv] = await Promise.all([usoModulos(dias), usoServidores(dias)]);
  const ativos = srv.size;
  const total = mods.reduce((s, m) => s + m.usos, 0);
  const usados = new Set(mods.map(m => m.modulo));
  const parados = Object.keys(T.MODULOS).filter(m => !usados.has(m) && !['qg', 'dev', 'vip', 'lab'].includes(m));
  const im = await imagem('ranking', {
    cor: COR, semente: 'kodafive-modulos', kicker: `PONTE DE COMANDO  •  ÚLTIMOS ${dias} DIAS`, titulo: 'Módulos mais usados',
    itens: mods.slice(0, 10).map(m => ({ nome: T.MODULOS[m.modulo]?.nome || m.modulo, v: m.usos, sub: `${m.servidores} servidores` })),
  }, 'modulos.jpg');
  return tela([
    im ? im.item : kit.texto(`## 📊 Módulos mais usados • ${dias} dias`),
    abas('modulos'),
    kit.sep(),
    kit.texto([
      `**${kit.num(total)}** interações em **${ativos}** servidores ativos`,
      ...mods.slice(0, 14).map((m, i) => `\`${String(i + 1).padStart(2, '0')}\` ${nomeMod(m.modulo)} • **${kit.num(m.usos)}** (${pct(m.usos, total)}%) • em ${pct(m.servidores, ativos)}% dos servidores ativos`),
    ].join('\n')),
    parados.length ? kit.texto(`### 💤 Sem uso no período\n${parados.map(nomeMod).join(' • ')}\n-# Candidatos a melhorar, divulgar ou simplificar.`) : null,
    kit.sep(),
    kit.linha(...[7, 30, 90].map(d => kit.botao({ id: `dev:modulos:${d}`, rotulo: `${d} dias`, estilo: d === dias ? 'primario' : 'secundario' }))),
  ], im?.anexo);
}

// ---------------------------------------------------------------- 🧠 Sistema
async function sistema(ctx) {
  const router = require('../core/router');
  const scheduler = require('../core/scheduler');
  const c = ctx.client;
  const t0 = Date.now();
  await db.one('SELECT 1 AS ok');
  const msBanco = Date.now() - t0;
  const tabelas = await db.one(`SELECT
    (SELECT COUNT(*)::int FROM bate_ponto) AS ponto, (SELECT COUNT(*)::int FROM entregas_farm) AS farm,
    (SELECT COUNT(*)::int FROM auditoria) AS auditoria, (SELECT COUNT(*)::int FROM uso_modulos) AS uso`);
  const mem = process.memoryUsage();
  const st = router.stats;
  const recusas = require('../core/recusas').totais;
  const img = paineis.estado();
  const media = st.interacoes ? Math.round(st.msTotal / st.interacoes) : 0;
  const t = await topoVivo(null, 'dev', {
    kicker: 'PONTE DE COMANDO', titulo: 'Sistema', sub: `Node ${process.version} • ligado há ${duracao(process.uptime() * 1000)}`,
    kpis: [
      { rotulo: 'RAM', valor: `${Math.round(mem.rss / 1048576)} MB`, tom: mem.rss > 700 * 1048576 ? 'alerta' : 'ok' },
      { rotulo: 'Ping', valor: `${c.ws.ping} ms`, tom: c.ws.ping > 300 ? 'alerta' : 'ok' },
      { rotulo: 'Interações', valor: kit.num(st.interacoes) },
      { rotulo: 'Erros', valor: st.erros, tom: st.erros ? 'ruim' : 'ok' },
    ],
  });
  const tarefas = scheduler.tarefas.map(tf => {
    const u = scheduler.ultimas.get(tf.nome);
    return `${u ? (u.erro ? '⚠️' : '✅') : '▫️'} \`${tf.nome}\` ${u ? `• ${ts(u.quando, 'R')} • ${u.ms} ms${u.erro ? ` • ${u.erro.slice(0, 60)}` : ''}` : '• ainda não rodou'}`;
  });
  return tela([
    ...t.itens,
    abas('sistema'),
    kit.sep(),
    kit.texto([
      '### ⚙️ Desempenho',
      `🧠 RAM ${Math.round(mem.rss / 1048576)} MB (heap ${Math.round(mem.heapUsed / 1048576)}/${Math.round(mem.heapTotal / 1048576)} MB) • 🗄️ banco ${msBanco} ms`,
      `⚡ **${kit.num(st.interacoes)}** interações • média ${media} ms • 🐢 ${st.lentas} lentas (+2,5 s)`,
      `🔁 Recusadas pelo Discord: ${recusas.resolvidas} resolvidas na nova tentativa • ${recusas.editadas} editadas direto • ${recusas.perdidas} sem confirmação`,
      `🖼️ Imagens: ${kit.num(img.feitos)} feitas • ${img.ativos} desenhando • ${img.naFila} na fila • ${img.recusados} recusadas • ${img.falhas} falhas`,
      `📦 Registros: ${kit.num(tabelas.ponto)} pontos • ${kit.num(tabelas.farm)} entregas • ${kit.num(tabelas.auditoria)} auditorias • ${kit.num(tabelas.uso)} linhas de uso`,
    ].join('\n')),
    kit.texto(`### ⏰ Tarefas agendadas\n${tarefas.slice(0, 20).join('\n') || '-# nenhuma'}`.slice(0, 1500)),
    kit.texto(`### 🚨 Últimos erros\n${router.ultimosErros.slice(0, 6).map(e => `\`${e.codigo}\` ${ts(e.quando, 'R')} • \`${e.rota}\`\n-# ${e.msg}`).join('\n') || `${kit.selo('verde')} Nenhum erro desde que o bot ligou.`}`.slice(0, 1200)),
    kit.sep(),
    kit.linha(kit.botao({ id: 'dev:sistema', rotulo: 'Atualizar', emoji: 'atualizar' })),
  ], t.anexo);
}

// ---------------------------------------------------------------- backup
async function exportar(gid) {
  const [sc, tags, metas, faq, al, exp, sug] = await Promise.all([
    db.one('SELECT * FROM server_config WHERE guild_id = $1', [gid]),
    db.rows('SELECT cargo_id, tag FROM cargo_tags WHERE guild_id = $1', [gid]),
    db.rows('SELECT item_nome, meta_quantidade, ciclo FROM meta_farm_config WHERE guild_id = $1', [gid]),
    db.rows('SELECT palavra_chave, resposta FROM auto_resposta WHERE guild_id = $1', [gid]),
    db.rows('SELECT nome, tipo, descricao, icone_url, servidor_id, posicao FROM aliancas WHERE guild_id = $1', [gid]),
    db.one('SELECT * FROM config_expurgo WHERE guild_id = $1', [gid]),
    db.one('SELECT * FROM config_sugestao WHERE guild_id = $1', [gid]),
  ]);
  return { version: 2, guild_id: gid, exportado_em: new Date().toISOString(), server_config: sc, cargo_tags: tags, metas_farm: metas, auto_resposta: faq, aliancas: al, config_expurgo: exp, config_sugestao: sug };
}

// Importa configurações (v1 ou v2). Nunca copia Premium nem IDs de mensagens.
async function importar(gid, d) {
  const BLOQ = new Set(['is_vip', 'vip_expira_em', 'vip_origem', 'vip_doado_por', 'vip_doado_em', 'msg_vitrine_farm', 'msg_vitrine_id', 'plantao_msg_id', 'ponto_msg_id', 'organograma_msg_id', 'boletim_ultimo', 'farm_ciclo_inicio']);
  let n = 0;
  if (d.server_config) {
    const patch = Object.fromEntries(Object.entries(d.server_config).filter(([k, v]) => cfgRepo.COLUNAS.has(k) && !BLOQ.has(k) && v !== null && v !== undefined));
    await cfgRepo.salvar(gid, patch); n++;
  }
  for (const t of d.cargo_tags || []) { await db.query('INSERT INTO cargo_tags (guild_id, cargo_id, tag) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING', [gid, t.cargo_id, t.tag]); n++; }
  for (const m of d.metas_farm || []) { await db.query('INSERT INTO meta_farm_config (guild_id, item_nome, meta_quantidade) VALUES ($1,$2,$3)', [gid, m.item_nome, m.meta_quantidade]); n++; }
  for (const f of d.auto_resposta || []) { await db.query('INSERT INTO auto_resposta (guild_id, palavra_chave, resposta) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING', [gid, f.palavra_chave, f.resposta]); n++; }
  for (const a of d.aliancas || []) { await db.query('INSERT INTO aliancas (guild_id, nome, tipo, descricao, icone_url, servidor_id, posicao) VALUES ($1,$2,$3,$4,$5,$6,$7)', [gid, a.nome, a.tipo || 'alianca', a.descricao || '', a.icone_url || '', a.servidor_id || '', a.posicao || 0]); n++; }
  if (d.config_expurgo) {
    const e = d.config_expurgo;
    await db.query(`INSERT INTO config_expurgo (guild_id, ativo, dias_sem_ponto, dias_sem_farm, cargo_manter_id, cargo_remover_id, cargo_aplicar_id, canal_log_id, aviso_dias)
      VALUES ($1,false,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT (guild_id) DO UPDATE SET dias_sem_ponto=$2, dias_sem_farm=$3, cargo_manter_id=$4, cargo_remover_id=$5, cargo_aplicar_id=$6, canal_log_id=$7, aviso_dias=$8`,
    [gid, e.dias_sem_ponto ?? 30, e.dias_sem_farm ?? 30, e.cargo_manter_id || '', e.cargo_remover_id || '', e.cargo_aplicar_id || '', e.canal_log_id || '', e.aviso_dias ?? 5]); n++;
  }
  return n;
}

module.exports = {
  nome: 'dev',
  gerarChave, exportar, importar,
  comandos: [{
    perm: 'dev',
    dados: new SlashCommandBuilder().setName('dev').setDescription('Painel do desenvolvedor do KodaFive.').setContexts(InteractionContextType.Guild),
    run: async (ctx) => { await ctx.adiar('reply'); return ctx.responder(await inicio(ctx)); },
  }],
  rotas: {
    inicio: { perm: 'dev', run: async (ctx) => { await ctx.adiar('update'); return ctx.atualizar(await inicio(ctx)); } },
    frota: { perm: 'dev', run: async (ctx, [ordem, p]) => ctx.atualizar(await frota(ctx, +p || 0, ordem)) },
    frota_ordem: { perm: 'dev', run: async (ctx) => ctx.atualizar(await frota(ctx, 0, ctx.valores[0])) },
    servidores: { perm: 'dev', run: async (ctx, [p]) => ctx.atualizar(await frota(ctx, +p || 0, 'membros')) }, // botões antigos
    saidas: { perm: 'dev', run: async (ctx, [p]) => ctx.atualizar(await saidas(ctx, +p || 0)) },
    servidor: { perm: 'dev', run: async (ctx) => ctx.atualizar(await servidor(ctx, ctx.valores[0])) },
    premium: { perm: 'dev', run: async (ctx) => ctx.atualizar(await premium(ctx)) },
    modulos: { perm: 'dev', run: async (ctx, [d]) => { await ctx.adiar('update'); return ctx.atualizar(await modulos(ctx, +d || 30)); } },
    sistema: { perm: 'dev', run: async (ctx) => ctx.atualizar(await sistema(ctx)) },
    avisar_venc: {
      perm: 'dev',
      run: async (ctx) => {
        await ctx.adiar('update');
        const r = await require('./vip').avisarVencimentos(ctx.client);
        return ctx.atualizar(await premium(ctx, r.avisados ? `-# ✅ ${r.enviados} de ${r.avisados} donos avisados por DM.` : '-# ℹ️ Todos os donos com Premium vencendo já foram avisados.'));
      },
    },
    dar: {
      perm: 'dev',
      run: async (ctx, [gid]) => {
        const dias = +ctx.valores[0];
        await cfgRepo.salvar(gid, { is_vip: true, vip_expira_em: dias ? new Date(Date.now() + dias * 86_400_000) : null, vip_origem: 'doacao', vip_doado_por: ctx.uid, vip_doado_em: new Date() });
        webhook({ title: 'Premium doado', color: 0xFACC15, description: `\`${gid}\` • ${dias ? `${dias} dias` : 'vitalício'} por <@${ctx.uid}>` });
        return ctx.atualizar(await servidor(ctx, gid));
      },
    },
    tirar: {
      perm: 'dev',
      run: async (ctx, [gid]) => {
        await cfgRepo.salvar(gid, { is_vip: false, vip_expira_em: null });
        return ctx.atualizar(await servidor(ctx, gid));
      },
    },
    gratis: {
      perm: 'dev',
      run: async (ctx) => {
        const atual = (await cfgRepo.global('modo_gratuito')) === 'true';
        await cfgRepo.salvarGlobal('modo_gratuito', String(!atual));
        await ctx.adiar('update');
        return ctx.atualizar(await inicio(ctx));
      },
    },
    chaves: {
      perm: 'dev', abreModal: true,
      run: (ctx) => ctx.modal(kit.modal({ id: 'dev:chaves_ok', titulo: 'Gerar chaves Premium', campos: [
        kit.campoTexto({ id: 'qtd', rotulo: 'Quantidade de chaves (1 a 50)', max: 2, valor: '1' }),
        kit.campoEscolha({ id: 'dias', rotulo: 'Validade do Premium', opcoes: [['7', '7 dias'], ['30', '30 dias'], ['90', '90 dias'], ['365', '1 ano'], ['0', 'Vitalício']].map(([v, r], i) => ({ valor: v, rotulo: r, padrao: i === 1 })) }),
        kit.campoTexto({ id: 'usos', rotulo: 'Usos por chave', max: 3, valor: '1' }),
      ] })),
    },
    chaves_ok: {
      perm: 'dev', modo: 'reply',
      run: async (ctx) => {
        const qtd = Math.min(50, Math.max(1, parseInt(ctx.campo('qtd'), 10) || 1));
        const dias = parseInt(ctx.escolha('dias') || '30', 10);
        const usos = Math.min(999, Math.max(1, parseInt(ctx.campo('usos'), 10) || 1));
        const chaves = Array.from({ length: qtd }, gerarChave);
        for (const k of chaves) await db.query('INSERT INTO vip_keys (key, dias_validade, usos_max) VALUES ($1,$2,$3)', [k, dias, usos]);
        return ctx.responder(kit.msg(kit.painel('vip', [
          kit.texto(`## 🔑 ${qtd} chave(s) • ${dias ? `${dias} dias` : 'vitalício'} • ${usos} uso(s)`),
          kit.texto(`\`\`\`\n${chaves.join('\n')}\n\`\`\``),
          kit.texto('-# Ativação: /kodafive › KodaFive Premium › Ativar chave'),
        ]), { efemero: true }));
      },
    },
    exportar: {
      perm: 'dev',
      run: (ctx) => ctx.atualizar(kit.msg(kit.painel('dev', [
        kit.texto('## 📦 Exportar backup\nEscolha o servidor (padrão: este). Para outro servidor, use a ficha dele na **Frota**.'),
        kit.linha(kit.botao({ id: `dev:exportar_ok:${ctx.gid}`, rotulo: 'Exportar este servidor', estilo: 'primario' }), kit.botao({ id: 'dev:inicio', rotulo: 'Voltar', emoji: 'voltar' })),
      ]))),
    },
    exportar_ok: {
      perm: 'dev', modo: 'reply',
      run: async (ctx, [gid]) => {
        const dados = await exportar(gid);
        await ctx.adiar('reply');
        return ctx.i.editReply({ content: `Backup de \`${gid}\` (configurações, sem Premium).`, files: [{ attachment: Buffer.from(JSON.stringify(dados, null, 2)), name: `kodafive-backup-${gid}.json` }] });
      },
    },
    importar: {
      perm: 'dev', abreModal: true,
      run: (ctx) => ctx.modal(kit.modal({ id: 'dev:importar_ok', titulo: 'Importar backup', campos: [
        kit.campoArquivo({ id: 'arquivo', rotulo: 'Arquivo .json do backup', tipos: '.json' }),
        kit.campoTexto({ id: 'destino', rotulo: 'ID do servidor de destino', max: 22, valor: ctx.gid }),
      ] })),
    },
    importar_ok: {
      perm: 'dev', modo: 'reply',
      run: async (ctx) => {
        const arq = ctx.arquivos('arquivo')[0];
        const destino = ctx.campo('destino').replace(/\D/g, '');
        if (!arq || !destino) return ctx.erro('Envie o arquivo e o ID do servidor.');
        if (arq.size > 2_000_000) return ctx.erro('Arquivo grande demais para um backup.');
        let dados;
        try { dados = await (await fetch(arq.url, { signal: AbortSignal.timeout(10_000) })).json(); } catch { return ctx.erro('Não consegui ler o arquivo. Confirme que é um .json de backup do KodaFive.'); }
        const n = await importar(destino, dados);
        return ctx.ok(`Backup importado em \`${destino}\`: **${n}** itens.\n-# Premium e mensagens publicadas não são copiados.`);
      },
    },
  },
  agendas: [{
    // métricas de uso: guarda 180 dias
    nome: 'limpar_uso', quando: (p) => p.hora === 4 && p.minuto === 20,
    run: () => db.query('DELETE FROM uso_modulos WHERE dia < $1::date', [diaBR(180)]),
  }],
};
