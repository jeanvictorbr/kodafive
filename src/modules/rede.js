// Rede KodaFive: facções que entram na rede compartilham quem foi expulso por traição.
// Quem denunciou NUNCA aparece para as outras facções. O registro expira em 90 dias,
// a pessoa pode contestar (quem decide é o dev do KodaFive) e tudo fica na auditoria.
const { SlashCommandBuilder, InteractionContextType } = require('discord.js');
const db = require('../core/db');
const kit = require('../ui/kit');
const { topoVivo } = require('../ui/topo');
const nav = require('../ui/nav');
const T = require('../ui/theme');
const cfgRepo = require('../repo/config');
const dc = require('../core/discord');
const { criarCache } = require('../core/cache');
const { ts } = require('../core/time');
const { webhook } = require('../core/log');

// Proteções contra abuso (exportadas para os testes poderem ajustar)
const LIMITES = { minMembros: 15, porDia: 5, dias: 90 };

const CATEGORIAS = {
  traicao:    { e: '🗡️', nome: 'Traição ou vazamento de informação' },
  golpe:      { e: '💰', nome: 'Golpe ou roubo de itens da facção' },
  infiltrado: { e: '🕵️', nome: 'Infiltrado de outra facção' },
  outro:      { e: '⚠️', nome: 'Outro motivo grave' },
};
const VIGENTE = "status IN ('ativo', 'contestado') AND expira_em > NOW()";
const COR_ALERTA = 0xD946EF;
const SELO = () => T.asset('logo/rede-selo.png');

// ---------------------------------------------------------------- participação
const cache = criarCache({ ttl: 60_000, max: 5000 });

function conf(gid) {
  return cache.obter(gid, async () => (await db.one('SELECT * FROM rede_membros WHERE guild_id = $1', [gid]))
    || { guild_id: gid, ativo: false, bloqueado: false, alertas: 0, canal_alerta_id: null });
}
async function participa(gid) {
  if (!gid) return null;
  const c = await conf(gid);
  return c.ativo && !c.bloqueado ? c : null;
}
async function salvarConf(gid, patch) {
  const permitidas = ['ativo', 'bloqueado', 'bloqueado_motivo', 'canal_alerta_id', 'entrou_em', 'entrou_por', 'saiu_em'];
  const k = Object.keys(patch).filter(x => permitidas.includes(x));
  await db.query('INSERT INTO rede_membros (guild_id) VALUES ($1) ON CONFLICT DO NOTHING', [gid]);
  if (k.length) await db.query(`UPDATE rede_membros SET ${k.map((c, i) => `${c} = $${i + 2}`).join(', ')} WHERE guild_id = $1`, [gid, ...k.map(c => patch[c])]);
  cache.delete(gid);
}

// ---------------------------------------------------------------- consulta
const plural = (n) => (n === 1 ? '1 ocorrência' : `${n} ocorrências`);

// Registros vigentes de uma pessoa. `gid` (opcional) só marca os que a própria facção fez; a origem nunca sai daqui.
async function consultar(uid, gid = null) {
  const regs = await db.rows(`SELECT id, guild_id, categoria, resumo, status, criado_em, expira_em FROM rede_registros
    WHERE user_id = $1 AND ${VIGENTE} ORDER BY criado_em DESC LIMIT 10`, [uid]);
  return {
    total: regs.length,
    itens: regs.map(({ guild_id: origem, ...r }) => ({ ...r, nosso: !!gid && origem === gid })),
  };
}

// Atalho para os outros módulos: alerta só se a facção participa e a pessoa tem registro
async function alertaPara(gid, uid) {
  if (!(await participa(gid))) return null;
  const r = await consultar(uid, gid);
  return r.total ? r : null;
}

function linhaRegistro(r) {
  const c = CATEGORIAS[r.categoria] || { e: '•', nome: r.categoria };
  return `${c.e} **${c.nome}** • ${ts(r.criado_em, 'd')}${r.nosso ? ' • *registrado por vocês*' : ''}${r.status === 'contestado' ? ' • ⏳ em contestação' : ''}` +
    (r.resumo ? `\n-# “${r.resumo}”` : '');
}

// Bloco pronto para encaixar em fichas, dossiês e alertas
function blocoAlerta(r, { titulo = `🚨 Alerta da Rede KodaFive • ${plural(r.total)}` } = {}) {
  return kit.texto(`### ${titulo}\n${r.itens.map(linhaRegistro).join('\n')}\n-# A facção que registrou não é revelada. Registros expiram em ${LIMITES.dias} dias.`);
}

function cardAlerta(user, r, contexto) {
  return kit.msg(kit.painel('rede', [
    kit.secao([
      `## 🚨 Alerta da Rede KodaFive`,
      `${kit.membro(user.id)} ${contexto}\n**${r.total === 1 ? 'Uma facção da rede registrou' : `${r.total} facções da rede registraram`}** essa pessoa.`,
    ], kit.thumb(user.displayAvatarURL?.({ size: 256 }) || SELO())),
    kit.sep(),
    kit.texto(r.itens.map(linhaRegistro).join('\n')),
    kit.sep(),
    kit.linha(kit.botao({ id: `tribunal:dossie:${user.id}`, rotulo: 'Abrir dossiê', emoji: { name: '🗂️' } })),
    kit.rodape('A facção que registrou não é revelada'),
  ], { cor: COR_ALERTA }));
}

// ---------------------------------------------------------------- registro
// Remove links, menções e formatação: o resumo vai para outras facções.
function limparResumo(s) {
  const t = String(s || '').replace(/\s+/g, ' ')
    .replace(/(https?:\/\/|discord\.gg\/|www\.)\S*/gi, '[link removido]')
    .replace(/[<>@#`*_~|\\]/g, '').trim().slice(0, 140);
  return t || null;
}

// Só dá para registrar quem passou pela facção (membro atual, ficha, ponto ou punição)
async function passouPelaFaccao(guild, uid) {
  if (await dc.membro(guild, uid)) return true;
  const r = await db.one(`SELECT EXISTS (SELECT 1 FROM recrutamento WHERE guild_id = $1 AND user_id = $2)
    OR EXISTS (SELECT 1 FROM conduta WHERE guild_id = $1 AND user_id = $2)
    OR EXISTS (SELECT 1 FROM bate_ponto WHERE guild_id = $1 AND user_id = $2) AS ok`, [guild.id, uid]);
  return !!r?.ok;
}

const registrosHoje = async (gid) =>
  (await db.one("SELECT COUNT(*)::int AS n FROM rede_registros WHERE guild_id = $1 AND criado_em > NOW() - INTERVAL '1 day'", [gid]))?.n || 0;

// Retorna { registro, dm } ou { erro }. `dm` é a promessa do aviso à pessoa (aguarde antes de expulsar/banir).
async function registrar({ client, guild, uid, categoria, resumo, por, condutaId = null }) {
  if (!(await participa(guild.id))) return { erro: 'Sua facção não participa da Rede KodaFive.' };
  if (!CATEGORIAS[categoria]) return { erro: 'Categoria inválida.' };
  const texto = limparResumo(resumo);
  if (categoria === 'outro' && !texto) return { erro: 'Para "Outro motivo grave", escreva um resumo curto do que aconteceu.' };
  if (uid === por) return { erro: 'Você não pode registrar a si mesmo.' };
  const user = await client.users.fetch(uid).catch(() => null);
  if (user?.bot) return { erro: 'Bots não podem ser registrados.' };
  if (!(await passouPelaFaccao(guild, uid))) return { erro: 'Só dá para registrar quem já passou pela facção (membro, ficha, ponto ou punição registrada).' };
  if ((await registrosHoje(guild.id)) >= LIMITES.porDia) return { erro: `Limite de ${LIMITES.porDia} registros por dia atingido. Tente de novo amanhã.` };

  let reg;
  try {
    reg = await db.one(`INSERT INTO rede_registros (user_id, guild_id, categoria, resumo, registrado_por, conduta_id, expira_em)
      VALUES ($1,$2,$3,$4,$5,$6, NOW() + make_interval(days => $7)) RETURNING *`,
    [uid, guild.id, categoria, texto, por, condutaId, LIMITES.dias]);
  } catch (e) {
    if (e.code === '23505' || /ux_rede_reg_vigente|duplicate key/i.test(e.message)) return { erro: 'Sua facção já tem um registro ativo dessa pessoa na rede.' };
    throw e;
  }
  cfgRepo.auditar(guild.id, por, 'rede.registrar', `${uid} #${reg.id} ${categoria}`);

  const dm = user ? dc.dm(user, cardAvisoDM(reg)) : Promise.resolve(false);
  return { registro: reg, dm };
}

// DM que a pessoa registrada recebe (com o botão de contestar)
function cardAvisoDM(reg) {
  const c = CATEGORIAS[reg.categoria] || { e: '•', nome: reg.categoria };
  return kit.msg(kit.painel('rede', [
    kit.texto(`## ${T.e('rede')} Aviso da Rede KodaFive\nUma facção registrou o seu perfil na Rede KodaFive.\n**Motivo:** ${c.e} ${c.nome}${reg.resumo ? `\n-# “${reg.resumo}”` : ''}`),
    kit.texto(`As facções da rede verão esse registro quando você entrar no servidor delas ou pedir alistamento. Ele expira ${ts(reg.expira_em, 'R')}.\nSe for injusto, conteste. **Quem analisa é a equipe do KodaFive, não a facção.**`),
    kit.linha(kit.botao({ id: `rede:contestar:${reg.id}`, rotulo: 'Contestar registro', estilo: 'primario', emoji: { name: '📝' } })),
    kit.rodape('Você também pode usar /rede em qualquer servidor com o KodaFive'),
  ], { cor: COR_ALERTA }));
}

// ---------------------------------------------------------------- painéis da facção
async function painel(ctx) {
  const [c, geral, nossos, hoje] = await Promise.all([
    conf(ctx.gid),
    db.one(`SELECT (SELECT COUNT(*)::int FROM rede_membros WHERE ativo AND NOT bloqueado) AS faccoes,
      (SELECT COUNT(*)::int FROM rede_registros WHERE ${VIGENTE}) AS registros`, []),
    db.one(`SELECT COUNT(*)::int AS n FROM rede_registros WHERE guild_id = $1 AND ${VIGENTE}`, [ctx.gid]),
    registrosHoje(ctx.gid),
  ]);
  const dentro = c.ativo && !c.bloqueado;
  const situacao = c.bloqueado
    ? '⛔ **Sua facção foi removida da rede** pela equipe KodaFive por uso indevido.\n-# Fale com o suporte da Koda Studios para revisar.'
    : dentro ? `🟢 **Sua facção faz parte da rede** desde ${ts(c.entrou_em, 'D')}` : '⚪ **Sua facção ainda não está na rede**';

  const t = await topoVivo(ctx.guild, 'rede', {
    titulo: 'Rede KodaFive', sub: 'Facções protegendo umas às outras: quem foi expulso por traição numa facção da rede vira alerta nas outras.',
    kpis: [
      { rotulo: 'Facções na rede', valor: kit.num(geral?.faccoes) },
      { rotulo: 'Registros ativos', valor: kit.num(geral?.registros) },
      ...(dentro ? [
        { rotulo: 'Alertas recebidos', valor: kit.num(c.alertas), tom: c.alertas ? 'alerta' : null },
        { rotulo: 'Registros de vocês', valor: nossos?.n || 0 },
      ] : []),
    ],
    ajustes: dentro ? [{ rotulo: 'Canal dos alertas', ok: !!c.canal_alerta_id }] : null,
  });
  return { ...kit.msg(kit.painel('rede', [
    ...t.itens,
    kit.sep(),
    kit.secao([
      situacao,
      `🛡️ **${kit.num(geral?.faccoes)}** facções na rede • 🗂️ **${kit.num(geral?.registros)}** registros ativos` +
        (dentro ? `\n🚨 **${kit.num(c.alertas)}** alertas recebidos • 📌 **${nossos?.n || 0}** registros de vocês (hoje ${hoje}/${LIMITES.porDia})` : ''),
    ], kit.thumb(SELO())),
    kit.sep(),
    dentro
      ? kit.texto(kit.campo('Canal dos alertas', `${kit.canal(c.canal_alerta_id)}\n-# Avisa quando alguém registrado entra no servidor. Fichas de alistamento e o Dossiê mostram o alerta sozinhos.`))
      : kit.texto([
        '**Como funciona**',
        '`1` Quem for expulso por traição pode ser compartilhado na rede: só o ID do Discord, a categoria e um resumo curto.',
        '`2` Quando essa pessoa entra no servidor de outra facção da rede, ou manda ficha, a equipe de lá recebe o alerta.',
        '`3` **O nome da facção que registrou nunca aparece.**',
        `\`4\` O registro expira em ${LIMITES.dias} dias e a pessoa pode contestar. Quem analisa é a equipe KodaFive.`,
        `-# Proteção: até ${LIMITES.porDia} registros por dia, só de quem passou pela facção. Registro falso tira a facção da rede.`,
      ].join('\n')),
    dentro ? kit.linha(kit.menuCanal({ id: 'rede:canal:painel', placeholder: 'Canal dos alertas da rede', padrao: [c.canal_alerta_id] })) : null,
    dentro
      ? nav.voltar([
        kit.botao({ id: 'rede:consultar', rotulo: 'Consultar', emoji: { name: '🔎' } }),
        kit.botao({ id: 'rede:varrer', rotulo: 'Varrer servidor', emoji: { name: '📡' } }),
        kit.botao({ id: 'rede:registrar', rotulo: 'Registrar', estilo: 'perigo', emoji: { name: '🗡️' } }),
        kit.botao({ id: 'rede:nossos', rotulo: 'Nossos registros', emoji: 'lista' }),
      ])
      : nav.voltar([kit.botao({ id: 'rede:entrar', rotulo: 'Entrar na rede', estilo: 'sucesso', emoji: 'rede', desativado: !!c.bloqueado })]),
    dentro ? kit.linha(kit.botao({ id: 'rede:sair', rotulo: 'Sair da rede', estilo: 'perigo' })) : null,
  ]), { efemero: true }), ...t.anexo };
}

async function telaEntrar(ctx) {
  const c = await conf(ctx.gid);
  const pequeno = (ctx.guild?.memberCount || 0) < LIMITES.minMembros;
  return kit.msg(kit.painel('rede', [
    kit.secao([
      `## ${T.e('rede')} Entrar na Rede KodaFive`,
      'Ao entrar, sua facção **passa a receber alertas** e **pode compartilhar** quem foi expulso por traição.',
    ], kit.thumb(SELO())),
    kit.sep(),
    kit.texto([
      '**Compromisso da facção**',
      '• Registrar só casos reais e graves: traição, vazamento, golpe ou infiltração.',
      '• Nada de registrar por briga pessoal, saída normal da facção ou inatividade.',
      '• O resumo não pode ter nomes, links ou dados pessoais.',
      '• Registro abusivo é removido e a facção sai da rede.',
    ].join('\n')),
    kit.sep(),
    kit.texto(`**1.** Escolha o canal onde os alertas vão chegar (de preferência só da liderança):`),
    kit.linha(kit.menuCanal({ id: 'rede:canal:entrar', placeholder: 'Canal dos alertas da rede', padrao: [c.canal_alerta_id] })),
    kit.texto(pequeno
      ? `⚠️ Seu servidor precisa ter pelo menos **${LIMITES.minMembros} membros** para entrar (proteção contra servidores falsos).`
      : `**2.** ${c.canal_alerta_id ? 'Tudo pronto. Confirme abaixo.' : 'Depois de escolher o canal, confirme abaixo.'}`),
    nav.voltarModulo('rede', [kit.botao({ id: 'rede:entrar_ok', rotulo: 'Concordo e quero entrar', estilo: 'sucesso', emoji: 'ok', desativado: !c.canal_alerta_id || pequeno })]),
  ]));
}

const seletorMembro = (titulo, texto, id) => kit.msg(kit.painel('rede', [
  kit.texto(`## ${titulo}\n${texto}`),
  kit.linha(kit.menuUsuario({ id, placeholder: 'Escolha a pessoa' })),
  nav.voltarModulo('rede'),
]));

async function telaConsulta(ctx, uid) {
  const user = await ctx.client.users.fetch(uid).catch(() => null);
  const r = await consultar(uid, ctx.gid);
  return kit.msg(kit.painel('rede', [
    kit.secao([
      `## 🔎 Consulta na Rede`,
      `${kit.membro(uid)} • \`${uid}\`\n${r.total ? `🚨 **${plural(r.total)}** na rede` : '✅ **Nada consta.** Nenhuma facção da rede registrou essa pessoa.'}`,
    ], kit.thumb(user?.displayAvatarURL?.({ size: 256 }) || SELO())),
    r.total ? kit.sep() : null,
    r.total ? kit.texto(r.itens.map(linhaRegistro).join('\n')) : null,
    nav.voltarModulo('rede', [kit.botao({ id: 'rede:consultar', rotulo: 'Outra consulta', emoji: { name: '🔎' } })]),
  ], { cor: r.total ? COR_ALERTA : 0x10B981 }));
}

async function varrer(ctx) {
  const membros = await dc.todosMembros(ctx.guild);
  const ids = [...membros.values()].filter(m => !m.user?.bot).map(m => m.id);
  const achados = ids.length ? await db.rows(`SELECT user_id, COUNT(*)::int AS n FROM rede_registros
    WHERE user_id = ANY($1) AND ${VIGENTE} GROUP BY user_id ORDER BY n DESC LIMIT 25`, [ids]) : [];
  return kit.msg(kit.painel('rede', [
    kit.texto(`## 📡 Varredura do servidor\n**${kit.num(ids.length)}** membros conferidos na rede.`),
    kit.sep(),
    kit.texto(achados.length
      ? `🚨 **${achados.length}** ${achados.length === 1 ? 'pessoa registrada está' : 'pessoas registradas estão'} no servidor:\n${achados.map(a => `• <@${a.user_id}> • ${plural(a.n)}`).join('\n')}`
      : '✅ **Servidor limpo.** Ninguém aqui tem registro na rede.'),
    achados.length ? kit.linha(kit.menu({ id: 'rede:consultar_ok', placeholder: 'Ver detalhes de…', opcoes: achados.map(a => {
      const m = membros.get(a.user_id);
      return { rotulo: m?.displayName || a.user_id, valor: a.user_id, descricao: plural(a.n) };
    }) })) : null,
    nav.voltarModulo('rede', [kit.botao({ id: 'rede:varrer', rotulo: 'Varrer de novo', emoji: 'atualizar' })]),
  ], { cor: achados.length ? COR_ALERTA : 0x10B981 }));
}

async function nossos(ctx) {
  const regs = await db.rows(`SELECT id, user_id, categoria, status, criado_em, expira_em FROM rede_registros
    WHERE guild_id = $1 AND ${VIGENTE} ORDER BY criado_em DESC LIMIT 25`, [ctx.gid]);
  return kit.msg(kit.painel('rede', [
    kit.texto(`## ${T.e('lista')} Registros de vocês na rede • ${regs.length}`),
    kit.sep(),
    kit.texto(regs.length
      ? regs.map(r => `${CATEGORIAS[r.categoria]?.e || '•'} **#${r.id}** <@${r.user_id}> • ${ts(r.criado_em, 'd')} • expira ${ts(r.expira_em, 'R')}${r.status === 'contestado' ? ' • ⏳ em contestação' : ''}`).join('\n')
      : '-# Sua facção não tem registros ativos.'),
    regs.length ? kit.linha(kit.menu({ id: 'rede:retirar', placeholder: 'Retirar um registro…', opcoes: regs.map(r => ({
      rotulo: `#${r.id} • ${CATEGORIAS[r.categoria]?.nome || r.categoria}`.slice(0, 100), valor: String(r.id), descricao: `Criado em ${new Date(r.criado_em).toLocaleDateString('pt-BR')}`,
    })) })) : null,
    nav.voltarModulo('rede'),
  ]));
}

function modalRegistro(uid, nome) {
  return kit.modal({ id: `rede:registrar_ok:${uid}`, titulo: `Rede • ${String(nome || uid).slice(0, 30)}`, campos: [
    kit.campoEscolha({ id: 'categoria', rotulo: 'Categoria', opcoes: Object.entries(CATEGORIAS).map(([v, c], i) => ({ valor: v, rotulo: `${c.e} ${c.nome}`, padrao: i === 0 })) }),
    kit.campoTexto({ id: 'resumo', rotulo: 'Resumo para a rede (opcional)', longo: true, obrigatorio: false, max: 140,
      descricao: 'Aparece para as outras facções. Sem nomes, links ou dados pessoais.', placeholder: 'Ex.: passou a localização do QG para a facção rival.' }),
  ] });
}

// ---------------------------------------------------------------- lado da pessoa registrada
async function minhaFicha(uid) {
  const regs = await db.rows(`SELECT r.id, r.categoria, r.resumo, r.status, r.criado_em, r.expira_em,
      (SELECT c.status FROM rede_contestacoes c WHERE c.registro_id = r.id) AS contestacao
    FROM rede_registros r WHERE r.user_id = $1 AND r.status IN ('ativo', 'contestado') AND r.expira_em > NOW()
    ORDER BY r.criado_em DESC LIMIT 5`, [uid]);
  const estado = { pendente: '⏳ contestação em análise', negada: '⛔ contestação negada' };
  return kit.msg(kit.painel('rede', [
    kit.secao([
      `## ${T.e('rede')} Seus registros na Rede KodaFive`,
      regs.length ? `Você tem **${plural(regs.length)}**. Facções da rede veem isso quando você entra ou pede alistamento.` : '✅ **Nada consta.** Você não tem nenhum registro na rede.',
    ], kit.thumb(SELO())),
    regs.length ? kit.sep() : null,
    regs.length ? kit.texto(regs.map(r => `${linhaRegistro(r)}\n-# Registro #${r.id} • expira ${ts(r.expira_em, 'R')}${r.contestacao ? ` • ${estado[r.contestacao] || r.contestacao}` : ''}`).join('\n')) : null,
    regs.some(r => !r.contestacao) ? kit.linha(...regs.filter(r => !r.contestacao).map(r =>
      kit.botao({ id: `rede:contestar:${r.id}`, rotulo: `Contestar #${r.id}`, estilo: 'primario', emoji: { name: '📝' } }))) : null,
    kit.rodape('Quem analisa contestações é a equipe KodaFive, não a facção'),
  ]), { efemero: true });
}

async function registroDaPessoa(id, uid) {
  const r = await db.one(`SELECT * FROM rede_registros WHERE id = $1 AND ${VIGENTE}`, [+id || 0]);
  return r && r.user_id === uid ? r : null;
}

// ---------------------------------------------------------------- painel do dev
async function devPainel(ctx) {
  const [n, pend, top] = await Promise.all([
    db.one(`SELECT (SELECT COUNT(*)::int FROM rede_membros WHERE ativo AND NOT bloqueado) AS faccoes,
      (SELECT COUNT(*)::int FROM rede_membros WHERE bloqueado) AS bloqueadas,
      (SELECT COUNT(*)::int FROM rede_registros WHERE ${VIGENTE}) AS registros`, []),
    db.rows(`SELECT c.id, c.criado_em, r.user_id, r.categoria FROM rede_contestacoes c JOIN rede_registros r ON r.id = c.registro_id
      WHERE c.status = 'pendente' ORDER BY c.criado_em LIMIT 25`, []),
    db.rows(`SELECT r.guild_id, COUNT(*)::int AS n, BOOL_OR(m.bloqueado) AS bloqueado FROM rede_registros r
      LEFT JOIN rede_membros m ON m.guild_id = r.guild_id WHERE r.criado_em > NOW() - INTERVAL '30 days'
      GROUP BY r.guild_id ORDER BY n DESC LIMIT 10`, []),
  ]);
  const nomeG = (gid) => ctx.client.guilds.cache.get(gid)?.name || gid;
  return kit.msg(kit.painel('dev', [
    kit.texto(`## ${T.e('rede')} Rede KodaFive • controle\n🛡️ **${n.faccoes}** facções • 🗂️ **${n.registros}** registros ativos • 📝 **${pend.length}** contestações pendentes • ⛔ **${n.bloqueadas}** bloqueadas`),
    kit.sep(),
    kit.texto(`### 📝 Contestações pendentes\n${pend.length ? pend.slice(0, 10).map(p => `• **#${p.id}** <@${p.user_id}> • ${CATEGORIAS[p.categoria]?.nome || p.categoria} • ${ts(p.criado_em, 'R')}`).join('\n') : '-# Nenhuma.'}`),
    pend.length ? kit.linha(kit.menu({ id: 'rede:dev_cont', placeholder: 'Analisar contestação…', opcoes: pend.map(p => ({ rotulo: `Contestação #${p.id}`, valor: String(p.id), descricao: CATEGORIAS[p.categoria]?.nome })) })) : null,
    kit.sep(),
    kit.texto(`### 📊 Quem mais registrou (30 dias)\n${top.length ? top.map(t => `${t.bloqueado ? '⛔' : '▫️'} **${nomeG(t.guild_id)}** • ${t.n} registros`).join('\n') : '-# Nenhum registro ainda.'}`),
    top.length ? kit.linha(kit.menu({ id: 'rede:dev_bloquear', placeholder: 'Bloquear ou liberar facção…', opcoes: top.map(t => ({
      rotulo: `${t.bloqueado ? 'Liberar' : 'Bloquear'} • ${nomeG(t.guild_id)}`.slice(0, 100), valor: t.guild_id, descricao: `${t.n} registros em 30 dias`,
    })) })) : null,
    kit.linha(kit.botao({ id: 'dev:inicio', rotulo: 'Voltar', emoji: 'voltar' }), kit.botao({ id: 'rede:dev', emoji: 'atualizar' })),
  ]));
}

async function devContestacao(ctx, cid) {
  const c = await db.one(`SELECT c.*, r.user_id AS alvo, r.guild_id, r.categoria, r.resumo, r.registrado_por, r.criado_em AS registrado_em, r.expira_em, r.id AS rid
    FROM rede_contestacoes c JOIN rede_registros r ON r.id = c.registro_id WHERE c.id = $1`, [+cid || 0]);
  if (!c) return kit.aviso('erro', 'Contestação não encontrada.');
  const hist = await db.one(`SELECT COUNT(*)::int AS total,
    (SELECT COUNT(*)::int FROM rede_contestacoes x JOIN rede_registros y ON y.id = x.registro_id WHERE y.guild_id = $1 AND x.status = 'aceita') AS aceitas
    FROM rede_registros WHERE guild_id = $1`, [c.guild_id]);
  const g = ctx.client.guilds.cache.get(c.guild_id);
  const cat = CATEGORIAS[c.categoria] || { e: '•', nome: c.categoria };
  const fechada = c.status !== 'pendente';
  return kit.msg(kit.painel('dev', [
    kit.texto(`## 📝 Contestação #${c.id}${fechada ? ` • ${c.status}` : ''}\nRegistro **#${c.rid}** • <@${c.alvo}> (\`${c.alvo}\`)`),
    kit.sep(),
    kit.texto([
      kit.campo('Registro', `${cat.e} ${cat.nome} • ${ts(c.registrado_em, 'f')} • expira ${ts(c.expira_em, 'R')}${c.resumo ? `\n“${c.resumo}”` : ''}`),
      kit.campo('Facção que registrou (só o dev vê)', `**${g?.name || 'fora do bot'}** • \`${c.guild_id}\` • por <@${c.registrado_por}>\n-# ${hist.total} registros no total • ${hist.aceitas} contestações aceitas contra ela`),
    ].join('\n')),
    kit.sep(),
    kit.texto(`### Defesa da pessoa\n${c.texto.slice(0, 1500)}`),
    fechada ? null : kit.linha(
      kit.botao({ id: `rede:dev_decidir:${c.id}:aceitar`, rotulo: 'Remover registro', estilo: 'sucesso', emoji: 'ok' }),
      kit.botao({ id: `rede:dev_decidir:${c.id}:negar`, rotulo: 'Manter registro', estilo: 'secundario' }),
      kit.botao({ id: `rede:dev_decidir:${c.id}:bloquear`, rotulo: 'Remover e bloquear facção', estilo: 'perigo' }),
    ),
    kit.linha(kit.botao({ id: 'rede:dev', rotulo: 'Voltar', emoji: 'voltar' })),
  ]));
}

async function bloquearFaccao(gid, por, motivo) {
  await salvarConf(gid, { bloqueado: true, ativo: false, bloqueado_motivo: motivo });
  const r = await db.query(`UPDATE rede_registros SET status = 'removido', removido_por = $2, removido_em = NOW(), motivo_remocao = 'facção bloqueada'
    WHERE guild_id = $1 AND status IN ('ativo', 'contestado')`, [gid, por]);
  cfgRepo.auditar(gid, por, 'rede.bloquear', motivo);
  return r.rowCount || 0;
}

// ---------------------------------------------------------------- módulo
module.exports = {
  nome: 'rede',
  painel, participa, consultar, alertaPara, blocoAlerta, cardAlerta, cardAvisoDM, registrar, modalRegistro, CATEGORIAS, LIMITES, limparResumo,
  comandos: [{
    perm: 'publico',
    dados: new SlashCommandBuilder().setName('rede').setDescription('Veja se você tem registro na Rede KodaFive e conteste se for injusto.')
      .setContexts(InteractionContextType.Guild),
    run: async (ctx) => ctx.responder(await minhaFicha(ctx.uid)),
  }],
  rotas: {
    // ---- facção
    entrar: { run: async (ctx) => ctx.atualizar(await telaEntrar(ctx)) },
    canal: {
      run: async (ctx, [volta]) => {
        await salvarConf(ctx.gid, { canal_alerta_id: ctx.valores[0] || null });
        cfgRepo.auditar(ctx.gid, ctx.uid, 'rede.canal', ctx.valores[0]);
        return ctx.atualizar(volta === 'entrar' ? await telaEntrar(ctx) : await painel(ctx));
      },
    },
    entrar_ok: {
      run: async (ctx) => {
        const c = await conf(ctx.gid);
        if (c.bloqueado) return ctx.erro('Sua facção foi removida da rede pela equipe KodaFive.');
        if ((ctx.guild?.memberCount || 0) < LIMITES.minMembros) return ctx.erro(`O servidor precisa ter pelo menos ${LIMITES.minMembros} membros para entrar na rede.`);
        if (!c.canal_alerta_id) return ctx.erro('Escolha primeiro o canal dos alertas.');
        await salvarConf(ctx.gid, { ativo: true, entrou_em: new Date(), entrou_por: ctx.uid, saiu_em: null });
        cfgRepo.auditar(ctx.gid, ctx.uid, 'rede.entrar');
        webhook({ title: 'Facção entrou na Rede', color: COR_ALERTA, description: `**${ctx.guild.name}**\n\`${ctx.gid}\` • ${ctx.guild.memberCount} membros • por <@${ctx.uid}>` });
        await ctx.atualizar(await painel(ctx));
        return ctx.ok('Sua facção agora faz parte da **Rede KodaFive**. Os alertas chegam no canal escolhido.', { titulo: 'Bem-vindos à rede' });
      },
    },
    sair: {
      run: (ctx) => ctx.atualizar(kit.msg(kit.painel('rede', [
        kit.texto(`## Sair da Rede KodaFive?\nSua facção para de receber alertas e não poderá registrar ninguém.\n-# Os registros que vocês já fizeram continuam valendo até expirar (dá para retirar antes em **Nossos registros**).`),
        nav.voltarModulo('rede', [kit.botao({ id: 'rede:sair_ok', rotulo: 'Sim, sair da rede', estilo: 'perigo' })]),
      ], { cor: 0xEF4444 }))),
    },
    sair_ok: {
      run: async (ctx) => {
        await salvarConf(ctx.gid, { ativo: false, saiu_em: new Date() });
        cfgRepo.auditar(ctx.gid, ctx.uid, 'rede.sair');
        return ctx.atualizar(await painel(ctx));
      },
    },
    consultar: { perm: 'rh', run: (ctx) => ctx.atualizar(seletorMembro('🔎 Consultar na rede', 'Escolha a pessoa para ver se alguma facção da rede registrou ela.', 'rede:consultar_ok')) },
    consultar_ok: {
      perm: 'rh',
      run: async (ctx) => {
        if (!(await participa(ctx.gid))) return ctx.erro('Entre na rede para consultar.');
        return ctx.atualizar(await telaConsulta(ctx, ctx.valores[0]));
      },
    },
    varrer: {
      run: async (ctx) => {
        if (!(await participa(ctx.gid))) return ctx.erro('Entre na rede para varrer o servidor.');
        await ctx.adiar('update');
        return ctx.atualizar(await varrer(ctx));
      },
    },
    registrar: { perm: 'tribunal', run: (ctx) => ctx.atualizar(seletorMembro('🗡️ Registrar na rede', 'Escolha quem foi expulso por traição. Para expulsar e registrar de uma vez, use **Expulsar** no Tribunal (botão direito no membro › Apps).', 'rede:registrar_alvo')) },
    registrar_alvo: {
      perm: 'tribunal', abreModal: true,
      run: async (ctx) => {
        const uid = ctx.valores[0];
        const m = await dc.membro(ctx.guild, uid);
        return ctx.modal(modalRegistro(uid, m?.displayName));
      },
    },
    registrar_modal: {
      perm: 'tribunal', abreModal: true,
      run: async (ctx, [uid]) => {
        const m = await dc.membro(ctx.guild, uid);
        return ctx.modal(modalRegistro(uid, m?.displayName));
      },
    },
    registrar_ok: {
      perm: 'tribunal', modo: 'reply',
      run: async (ctx, [uid]) => {
        const r = await registrar({ client: ctx.client, guild: ctx.guild, uid, categoria: ctx.escolha('categoria'), resumo: ctx.campo('resumo'), por: ctx.uid });
        if (r.erro) return ctx.erro(r.erro);
        const c = CATEGORIAS[r.registro.categoria];
        return ctx.ok(`<@${uid}> foi registrado na rede como **${c.e} ${c.nome}**.\n-# Registro #${r.registro.id} • expira ${ts(r.registro.expira_em, 'R')}. A pessoa foi avisada e pode contestar.`, { titulo: 'Registro feito' });
      },
    },
    nossos: { run: async (ctx) => ctx.atualizar(await nossos(ctx)) },
    retirar: {
      run: async (ctx) => {
        const r = await db.one(`UPDATE rede_registros SET status = 'removido', removido_por = $3, removido_em = NOW(), motivo_remocao = 'retirado pela facção'
          WHERE id = $1 AND guild_id = $2 AND status IN ('ativo', 'contestado') RETURNING id, user_id`, [+ctx.valores[0] || 0, ctx.gid, ctx.uid]);
        if (r) {
          cfgRepo.auditar(ctx.gid, ctx.uid, 'rede.retirar', `${r.user_id} #${r.id}`);
          await db.query("UPDATE rede_contestacoes SET status = 'aceita', decidido_por = $2, decidido_em = NOW() WHERE registro_id = $1 AND status = 'pendente'", [r.id, ctx.uid]);
        }
        return ctx.atualizar(await nossos(ctx));
      },
    },

    // ---- pessoa registrada (funciona por DM ou com /rede)
    contestar: {
      perm: 'publico', dm: true, abreModal: true,
      run: async (ctx, [id]) => {
        const r = await registroDaPessoa(id, ctx.uid);
        if (!r) return ctx.info('Esse registro não existe mais ou já expirou.');
        const ja = await db.one('SELECT status FROM rede_contestacoes WHERE registro_id = $1', [r.id]);
        if (ja) return ctx.info(ja.status === 'pendente' ? 'Sua contestação já está em análise. A resposta chega por DM.' : 'Esse registro já teve uma contestação analisada.');
        return ctx.modal(kit.modal({ id: `rede:contestar_ok:${r.id}`, titulo: `Contestar registro #${r.id}`, campos: [
          kit.campoTexto({ id: 'texto', rotulo: 'Sua versão dos fatos', longo: true, min: 30, max: 1200,
            descricao: 'Explique por que o registro é injusto. Provas (links de clipes, prints) ajudam.', placeholder: 'Conte o que aconteceu do seu lado.' }),
        ] }));
      },
    },
    contestar_ok: {
      perm: 'publico', dm: true, modo: 'reply',
      run: async (ctx, [id]) => {
        const r = await registroDaPessoa(id, ctx.uid);
        if (!r) return ctx.info('Esse registro não existe mais ou já expirou.');
        let c;
        try {
          c = await db.one('INSERT INTO rede_contestacoes (registro_id, user_id, texto) VALUES ($1,$2,$3) RETURNING id', [r.id, ctx.uid, ctx.campo('texto').slice(0, 1500)]);
        } catch { return ctx.info('Esse registro já tem uma contestação.'); }
        await db.query("UPDATE rede_registros SET status = 'contestado' WHERE id = $1 AND status = 'ativo'", [r.id]);
        cfgRepo.auditar(r.guild_id, ctx.uid, 'rede.contestar', `#${r.id}`);
        webhook({ title: `Contestação na Rede #${c.id}`, color: COR_ALERTA, description: `Registro #${r.id} • <@${ctx.uid}>\nAnalise em **/dev › Rede**.` });
        return ctx.ok('Sua contestação foi enviada para a equipe KodaFive. A resposta chega por DM, então mantenha a DM aberta.', { titulo: 'Contestação enviada' });
      },
    },

    // ---- desenvolvedor
    dev: { perm: 'dev', run: async (ctx) => ctx.atualizar(await devPainel(ctx)) },
    dev_cont: { perm: 'dev', run: async (ctx) => ctx.atualizar(await devContestacao(ctx, ctx.valores[0])) },
    dev_decidir: {
      perm: 'dev',
      run: async (ctx, [cid, acao]) => {
        const c = await db.one("UPDATE rede_contestacoes SET status = $2, decidido_por = $3, decidido_em = NOW() WHERE id = $1 AND status = 'pendente' RETURNING *",
          [+cid || 0, acao === 'negar' ? 'negada' : 'aceita', ctx.uid]);
        if (!c) return ctx.info('Essa contestação já foi decidida.');
        const reg = await db.one('SELECT * FROM rede_registros WHERE id = $1', [c.registro_id]);
        if (acao === 'negar') {
          await db.query("UPDATE rede_registros SET status = 'ativo' WHERE id = $1 AND status = 'contestado'", [reg.id]);
        } else {
          await db.query(`UPDATE rede_registros SET status = 'removido', removido_por = $2, removido_em = NOW(), motivo_remocao = 'contestação aceita'
            WHERE id = $1 AND status IN ('ativo', 'contestado')`, [reg.id, ctx.uid]);
          if (acao === 'bloquear') await bloquearFaccao(reg.guild_id, ctx.uid, `contestação #${c.id} aceita`);
        }
        cfgRepo.auditar(reg.guild_id, ctx.uid, `rede.contestacao.${acao}`, `#${c.id}`);
        const user = await ctx.client.users.fetch(c.user_id).catch(() => null);
        if (user) dc.dm(user, acao === 'negar'
          ? kit.aviso('info', `A equipe KodaFive analisou sua contestação do registro #${reg.id} e decidiu **manter o registro**. Ele expira sozinho ${ts(reg.expira_em, 'R')}.`, { titulo: 'Rede KodaFive' })
          : kit.aviso('ok', `Sua contestação do registro #${reg.id} foi **aceita** e o registro foi apagado da rede.`, { titulo: 'Rede KodaFive' }));
        return ctx.atualizar(await devContestacao(ctx, c.id));
      },
    },
    dev_bloquear: {
      perm: 'dev',
      run: async (ctx) => {
        const gid = ctx.valores[0];
        const c = await conf(gid);
        if (c.bloqueado) {
          await salvarConf(gid, { bloqueado: false, bloqueado_motivo: null });
          cfgRepo.auditar(gid, ctx.uid, 'rede.liberar');
        } else await bloquearFaccao(gid, ctx.uid, 'bloqueada pelo dev');
        return ctx.atualizar(await devPainel(ctx));
      },
    },
  },
  eventos: {
    // Alguém registrado entrou no servidor de uma facção da rede
    guildMemberAdd: async (m) => {
      if (m.user?.bot) return;
      const c = await participa(m.guild.id);
      if (!c?.canal_alerta_id) return;
      const r = await consultar(m.id, m.guild.id);
      if (!r.total) return;
      const ok = await dc.enviar(m.client, c.canal_alerta_id, cardAlerta(m.user, r, 'acabou de **entrar no servidor**.'));
      if (ok) {
        await db.query('UPDATE rede_membros SET alertas = alertas + 1 WHERE guild_id = $1', [m.guild.id]);
        cache.delete(m.guild.id);
      }
    },
  },
  agendas: [{
    nome: 'expirar', quando: (p) => p.hora === 4 && p.minuto === 10,
    run: async () => {
      await db.query("UPDATE rede_registros SET status = 'expirado' WHERE status IN ('ativo', 'contestado') AND expira_em <= NOW()");
      await db.query("UPDATE rede_contestacoes c SET status = 'negada', decidido_em = NOW() FROM rede_registros r WHERE r.id = c.registro_id AND c.status = 'pendente' AND r.status = 'expirado'");
    },
  }],
};
