// Teste de fumaça: Postgres real em memória (PGlite) + Discord simulado.
// Clica em todos os fluxos principais e valida cada painel contra os limites do Discord.
process.env.DEV_IDS = 'u1';
process.env.LOG_LEVEL = 'warn';
process.env.ASSET_BASE_URL = 'https://cdn.exemplo/assets';

const assert = require('assert');
const db = require('../src/core/db');

let falhas = 0, passos = 0;
const erros = [];

const { validarPayload, validarModal } = require('./validar');

// ---------------- Discord simulado ----------------
let seq = 1000;
const enviados = [];
const mkMsg = (cid, p) => ({
  id: String(++seq), channelId: cid, payload: p,
  attachments: { first: () => (p?.files?.length ? { url: `https://cdn.discordapp.com/att/${seq}.png` } : null) },
  startThread: async () => ({ id: 'th' + seq }), edit: async (x) => mkMsg(cid, x), delete: async () => {},
});
const canais = new Map();
const mkCanal = (id) => canais.get(id) || canais.set(id, {
  id, isTextBased: () => true, get guild() { return guild; },
  send: async (p) => {
    if (id.startsWith('c-semanexo') && p?.files?.length) throw new Error('Missing Permissions');
    const v = validarPayload(p, `envio #${id}`); erros.push(...v); enviados.push({ id, p }); return mkMsg(id, p); },
  messages: { fetch: async () => null },
}).get(id);

const roles = new Map([['r1', { id: 'r1', name: 'Liderança', position: 10 }], ['r2', { id: 'r2', name: 'Membro', position: 5 }], ['r3', { id: 'r3', name: 'Suspenso', position: 1 }], ['r4', { id: 'r4', name: 'Cabo', position: 6 }]]);
const mkUser = (id, nome) => ({ id, bot: false, username: nome, globalName: nome, tag: nome, displayAvatarURL: () => `https://cdn/${id}.png`, send: async () => ({}) });
function mkMembro(id, nome, cargos) {
  const rc = new Map(cargos.map(r => [r, roles.get(r)]));
  rc.equals = (o) => o.size === rc.size && [...rc.keys()].every(k => o.has(k));
  return {
    id, user: mkUser(id, nome), displayName: nome, nickname: null, manageable: true, partial: false,
    joinedAt: new Date(Date.now() - 90 * 86_400_000), joinedTimestamp: Date.now() - 90 * 86_400_000,
    permissions: { has: () => id === 'u1' },
    roles: { cache: rc, add: async (r) => rc.set(r, roles.get(r)), remove: async (r) => [].concat(r).forEach(x => rc.delete(x)) },
    setNickname: async function (n) { this.nickname = n; },
    kick: async function () { this.expulso = true; },
  };
}
const membros = new Map([['u1', mkMembro('u1', 'Chefe', ['r1', 'r2'])], ['u2', mkMembro('u2', 'Novato', ['r2'])], ['u3', mkMembro('u3', 'Sumido', ['r2'])]]);
const guild = {
  id: 'g1', name: 'Facção Teste', ownerId: 'u1', memberCount: membros.size, iconURL: () => null,
  roles: { cache: roles },
  members: {
    cache: membros, fetch: async (x) => (typeof x === 'string' ? membros.get(x) : membros), ban: async (id) => { banidos.add(id); },
    me: { nickname: null, displayName: 'KodaFive', avatarURL: () => null, bannerURL: () => null },
    editMe: async (o) => { editadosMe.push(o); },
  },
};
const editadosMe = [];
const banidos = new Set();
const client = {
  user: { id: 'bot', tag: 'KodaFive#0001' },
  guilds: { cache: Object.assign(new Map([['g1', guild]]), { reduce: (f, i) => [...[guild]].reduce(f, i) }) },
  channels: { cache: new Map(), fetch: async (id) => mkCanal(id) },
  users: { fetch: async (id) => membros.get(id)?.user },
  ws: { ping: 42 },
};
for (const m of membros.values()) m.guild = guild, m.client = client;
guild.client = client; // como no discord.js

function interacao({ tipo, id, valores = [], campos = {}, comando, uid = 'u1', alvo, msg, dm = false, recusar = 0 }) {
  const m = membros.get(uid);
  const resp = [];
  // o Discord recusa as próximas `recusar` respostas (erro 50027), como em produção
  const porToken = (tipo) => async (p) => {
    i.tentativas++;
    if (recusar-- > 0) throw Object.assign(new Error('Invalid Webhook Token'), { code: 50027 });
    resp.push([tipo, p]);
  };
  const i = {
    tentativas: 0, createdTimestamp: Date.now(),
    client, guild: dm ? null : guild, guildId: dm ? null : 'g1', channelId: 'c-atual', user: m.user, member: dm ? null : m, customId: id, commandName: comando, values: valores,
    replied: false, deferred: false, resp,
    isRepliable: () => true, isAutocomplete: () => false,
    isChatInputCommand: () => tipo === 'comando', isContextMenuCommand: () => tipo === 'contexto',
    isMessageComponent: () => tipo === 'botao' || tipo === 'menu', isModalSubmit: () => tipo === 'modal', isFromMessage: () => !!msg,
    reply: async (p) => { i.replied = true; resp.push(['reply', p]); },
    update: async (p) => { i.replied = true; resp.push(['update', p]); },
    editReply: porToken('editReply'),
    followUp: porToken('followUp'),
    deferReply: async () => { i.deferred = true; },
    deferUpdate: async () => { i.deferred = true; },
    showModal: async (md) => { i.replied = true; resp.push(['modal', md]); },
    message: msg || { id: 'm1', components: [] },
    channel: mkCanal('c-atual'),
    options: { getUser: () => (alvo ? membros.get(alvo).user : null) },
    targetUser: alvo ? membros.get(alvo).user : undefined,
    targetMember: alvo ? membros.get(alvo) : undefined,
    fields: {
      getTextInputValue: (k) => { if (!(k in campos)) throw new Error('sem campo ' + k); return campos[k]; },
      getStringSelectValues: (k) => campos[k],
      getSelectedUsers: (k) => (campos[k] ? { first: () => membros.get(campos[k]).user } : null),
      getSelectedRoles: () => null,
      getUploadedFiles: (k) => (campos[k] ? new Map(campos[k].map((a, n) => [String(n), a])) : null),
      getRadioGroup: (k) => campos[k] ?? null,
      getCheckboxGroup: (k) => campos[k] ?? [],
    },
  };
  return i;
}

const router = require('../src/core/router');
async function clicar(rotulo, opts) {
  passos++;
  const i = interacao(opts);
  await router.tratar(i);
  if (!i.resp.length) { falhas++; erros.push(`${rotulo}: nenhuma resposta`); return i; }
  for (const [tipo, p] of i.resp) {
    if (tipo === 'modal') erros.push(...validarModal(p, rotulo));
    else erros.push(...validarPayload(p, rotulo));
    const txt = JSON.stringify(p);
    if (txt.includes('Código do erro')) { falhas++; erros.push(`${rotulo}: erro interno no handler`); }
  }
  return i;
}
const texto = (i) => JSON.stringify(i.resp);
const comandoJSON = () => [...router.comandos.values()].map(c => c.dados.toJSON());

// ---------------- execução ----------------
(async () => {
  let i;
  const { PGlite } = await import('@electric-sql/pglite');
  const pg = new PGlite();
  db.usarDriver({
    query: async (sql, params = []) => {
      if (!params.length) { const r = await pg.exec(sql); const u = r[r.length - 1] || { rows: [] }; return { rows: u.rows, rowCount: u.affectedRows ?? u.rows.length }; }
      const r = await pg.query(sql, params);
      return { rows: r.rows, rowCount: r.affectedRows ?? r.rows.length };
    },
  });
  await db.migrar();
  await db.query('DELETE FROM schema_migrations');
  await db.migrar(); // idempotente: roda de novo sem quebrar
  console.log('✔ migrações (2x)');

  router.carregar();
  comandoJSON();
  console.log(`✔ ${router.modulos.length} módulos, ${router.rotas.size} rotas, ${router.comandos.size} comandos`);

  // legado
  for (const id of ['btn_abrir_modal_novato', 'btn_aprovar_123', 'btn_reprovar_123', 'btn_ponto_entrar', 'btn_ponto_sair', 'btn_ponto_status',
    'btn_abrir_modal_entrega', 'btn_ver_progresso_farm', 'btn_plantao_iniciar', 'btn_plantao_agendar', 'btn_plantao_finalizar',
    'btn_enviar_sugestao', 'btn_sug_aprovar_5', 'btn_sug_recusar_5', 'btn_sug_analisar_5']) {
    assert(router.resolver(id), `legado sem rota: ${id}`);
  }
  console.log('✔ botões da v1 redirecionados');

  // Central e todos os módulos
  i = await clicar('/kodafive', { tipo: 'comando', comando: 'kodafive' });
  assert(i.resp.some(([, p]) => p?.files?.[0]?.name === 'topo.jpg' && Buffer.isBuffer(p.files[0].attachment)), 'Central sem topo em imagem');
  assert(texto(i).includes('attachment://topo.jpg') && texto(i).includes('qg:abrir:rh'), 'Central sem imagem ou sem próximo passo clicável');
  const { MENU } = { MENU: ['rh', 'ponto', 'farm', 'plantao', 'tribunal', 'rede', 'xp', 'promocao', 'tags', 'alerta', 'saude', 'boletim', 'organo', 'expurgo', 'faq', 'aliancas', 'sugestoes', 'vip'] };
  i = await clicar('qg:ir boletim sem premium', { tipo: 'menu', id: 'qg:ir', valores: ['boletim'], msg: {} });
  assert(texto(i).includes('Recurso Premium'), 'módulo premium deveria mostrar oferta');
  await clicar('/dev', { tipo: 'comando', comando: 'dev' });
  await clicar('dev:gratis', { tipo: 'botao', id: 'dev:gratis', msg: {} });
  for (const m of MENU) await clicar(`qg:ir ${m}`, { tipo: 'menu', id: 'qg:ir', valores: [m], msg: {} });
  i = await clicar('membro sem permissão', { tipo: 'botao', id: 'farm:nova', uid: 'u2', msg: {} });
  assert(texto(i).includes('Acesso restrito'), 'permissão não barrou');

  // Configuração genérica
  for (const [col, mod, v] of [['canal_rh_id', 'rh', 'c-rh'], ['cargo_aprovado_id', 'rh', 'r2'], ['canal_ponto_id', 'ponto', 'c-ponto'], ['canal_log_farm_id', 'farm', 'c-farm'],
    ['cargo_tribunal_id', 'tribunal', 'r1'], ['canal_log_tribunal_id', 'tribunal', 'c-trib'], ['cargo_suspenso_id', 'tribunal', 'r3'], ['plantao_log_id', 'plantao', 'c-plog'],
    ['cargo_alerta_id', 'alerta', 'r2'], ['boletim_canal_id', 'boletim', 'c-bol']]) {
    await clicar(`cfg ${col}`, { tipo: 'menu', id: `qg:cfg:${col}:${mod}`, valores: [v], msg: {} });
  }
  i = await clicar('cfg coluna inválida', { tipo: 'menu', id: 'qg:cfg:is_vip_hack:rh', valores: ['true'], msg: {} });

  // RH
  await clicar('rh:abrir', { tipo: 'botao', id: 'rh:abrir', uid: 'u2', msg: {} });
  await clicar('rh:enviar', { tipo: 'modal', id: 'rh:enviar', uid: 'u2', campos: { nome: 'Tony', passaporte: '4521', exp: 'Joguei 2 anos em facção', recrutador: 'u1', perfil: ['antes', 'mic'] } });
  i = await clicar('rh:enviar duplicada', { tipo: 'modal', id: 'rh:enviar', uid: 'u2', campos: { nome: 'Tony', passaporte: '4521', exp: 'Joguei 2 anos em facção', perfil: [] } });
  assert(texto(i).includes('já tem uma ficha'), 'ficha duplicada passou');
  const ficha = await db.one("SELECT id FROM recrutamento WHERE user_id = 'u2'");
  await clicar('rh:aprovar', { tipo: 'botao', id: `rh:aprovar:${ficha.id}`, msg: {} });
  assert.equal(membros.get('u2').nickname, 'Tony | 4521');
  i = await clicar('rh:aprovar de novo', { tipo: 'botao', id: `rh:aprovar:${ficha.id}`, msg: {} });
  assert(texto(i).includes('já foi analisada'));
  await clicar('rh:enviar u3', { tipo: 'modal', id: 'rh:enviar', uid: 'u3', campos: { nome: 'Zé', passaporte: '9', exp: 'Sem experiência nenhuma', perfil: [] } });
  await clicar('btn_reprovar_u3 (legado)', { tipo: 'botao', id: 'btn_reprovar_u3'.replace('u3', 'u3'), msg: {} });
  const f3 = await db.one("SELECT id FROM recrutamento WHERE user_id = 'u3'");
  await clicar('rh:reprovar', { tipo: 'botao', id: `rh:reprovar:${f3.id}`, msg: {} });
  await clicar('rh:reprovar_ok', { tipo: 'modal', id: `rh:reprovar_ok:${f3.id}`, campos: { motivo: 'Sem experiência' }, msg: {} });
  for (const r of ['rh:ranking', 'rh:visual', 'rh:publicar']) await clicar(r, { tipo: 'botao', id: r, msg: {} });
  await clicar('rh:visual_ok', { tipo: 'modal', id: 'rh:visual_ok', campos: { titulo: 'Vem pra família', desc: '', banner: '', formato: '{nome} [{id}]' }, msg: {} });
  await clicar('rh:publicar_ok', { tipo: 'menu', id: 'rh:publicar_ok', valores: ['c-pub'], msg: {} });
  let pub = enviados.filter(e => e.id === 'c-pub').pop()?.p;
  assert(pub?.files?.[0]?.name === 'alistamento.jpg' && JSON.stringify(pub.components).includes('attachment://alistamento.jpg'), 'alistamento sem cartão em imagem');
  // canal sem permissão de anexar: publica sem a imagem gerada, sem erro
  i = await clicar('rh:publicar_ok sem anexo', { tipo: 'menu', id: 'rh:publicar_ok', valores: ['c-semanexo-rh'], msg: {} });
  pub = enviados.filter(e => e.id === 'c-semanexo-rh').pop()?.p;
  assert(pub && !pub.files && texto(i).includes('Painel publicado'), 'alistamento não caiu para a versão sem imagem');
  i = await clicar('qg:abrir rh', { tipo: 'botao', id: 'qg:abrir:rh', msg: {} });
  assert(texto(i).includes('attachment://topo.jpg') && texto(i).includes('Canal de fichas'), 'painel do RH sem topo');

  // Ponto
  await clicar('ponto:publicar_ok', { tipo: 'menu', id: 'ponto:publicar_ok', valores: ['c-pp'], msg: {} });
  await clicar('btn_ponto_entrar (legado)', { tipo: 'botao', id: 'btn_ponto_entrar', uid: 'u2', msg: {} });
  i = await clicar('ponto:entrar 2x', { tipo: 'botao', id: 'ponto:entrar', uid: 'u2', msg: {} });
  assert(texto(i).includes('já está aberto'));
  await clicar('ponto:status', { tipo: 'botao', id: 'ponto:status', uid: 'u2', msg: {} });
  await clicar('ponto:sair', { tipo: 'botao', id: 'ponto:sair', uid: 'u2', msg: {} });
  await clicar('ponto:entrar u1', { tipo: 'botao', id: 'ponto:entrar', msg: {} });
  await clicar('ponto:forcar_ok', { tipo: 'menu', id: 'ponto:forcar_ok', valores: ['u1'], msg: {} });
  await clicar('ponto:ranking', { tipo: 'botao', id: 'ponto:ranking:30', msg: {} });
  await clicar('ponto:max', { tipo: 'menu', id: 'ponto:max', valores: ['8'], msg: {} });
  // painel ao vivo: imagem anexada + resumo; ranking público
  let pp = enviados.filter(e => e.id === 'c-pp').pop()?.p;
  assert(pp?.files?.[0]?.name === 'ponto.jpg' && Buffer.isBuffer(pp.files[0].attachment), 'painel do ponto sem imagem ao vivo');
  assert(JSON.stringify(pp.components).includes('attachment://ponto.jpg'), 'painel do ponto não mostra a imagem');
  i = await clicar('ponto:top', { tipo: 'botao', id: 'ponto:top', uid: 'u2', msg: {} });
  assert(texto(i).includes('Ranking de horas'), 'ranking público do ponto não abriu');
  // sem espaço na fila de desenho: o painel sai em texto, sem erro
  const paineisUI = require('../src/ui/paineis');
  paineisUI.FILA.max = 0;
  require('../src/ui/topo').esquecer(); // imagens já prontas continuam valendo; aqui testamos sem nenhuma
  i = await clicar('/kodafive sem imagem', { tipo: 'comando', comando: 'kodafive' });
  assert(!i.resp.some(([, p]) => p?.files?.length) && texto(i).includes('Implanta'), 'Central não caiu para texto');
  for (const m of ['tribunal', 'farm', 'saude', 'rede']) {
    i = await clicar(`qg:abrir ${m} sem imagem`, { tipo: 'botao', id: `qg:abrir:${m}`, msg: {} });
    assert(!texto(i).includes('attachment://topo.jpg'), `${m} não caiu para texto`);
  }
  await clicar('ponto:publicar_ok sem imagem', { tipo: 'menu', id: 'ponto:publicar_ok', valores: ['c-pp2'], msg: {} });
  pp = enviados.filter(e => e.id === 'c-pp2').pop()?.p;
  assert(pp && !pp.files && JSON.stringify(pp.components).includes('Em serviço agora'), 'painel do ponto não caiu para texto');
  paineisUI.FILA.max = 120;

  // Farm
  await clicar('farm:nova_ok', { tipo: 'modal', id: 'farm:nova_ok', campos: { item: 'Pó de ferro', qtd: '500' }, msg: {} });
  await clicar('farm:nova_ok 2', { tipo: 'modal', id: 'farm:nova_ok', campos: { item: 'Cobre', qtd: '100' }, msg: {} });
  await clicar('farm:entregar', { tipo: 'botao', id: 'farm:entregar', uid: 'u2', msg: {} });
  const meta = await db.one("SELECT id FROM meta_farm_config WHERE item_nome = 'Pó de ferro'");
  const print = [{ url: 'https://cdn/print.png', name: 'print.png', contentType: 'image/png' }];
  i = await clicar('farm:enviar', { tipo: 'modal', id: 'farm:enviar', uid: 'u2', campos: { meta: [String(meta.id)], qtd: '600', print } });
  assert(texto(i).includes('Meta batida'), 'meta individual não detectada');
  i = await clicar('farm:enviar sem print', { tipo: 'modal', id: 'farm:enviar', uid: 'u2', campos: { meta: [String(meta.id)], qtd: '5' } });
  assert(texto(i).includes('Anexe o print'));
  await clicar('farm:meu', { tipo: 'botao', id: 'btn_ver_progresso_farm', uid: 'u2', msg: {} });
  await clicar('farm:ajuste coletiva', { tipo: 'menu', id: 'farm:ajuste', valores: ['modo:coletiva'], msg: {} });
  await clicar('farm:ajuste reset', { tipo: 'menu', id: 'farm:ajuste', valores: ['reset'], msg: {} });
  await clicar('farm:ajuste mensal', { tipo: 'menu', id: 'farm:ajuste', valores: ['ciclo:mensal'], msg: {} });
  await clicar('farm:ajuste reset mensal', { tipo: 'menu', id: 'farm:ajuste', valores: ['reset'], msg: {} });
  await clicar('farm:dia', { tipo: 'menu', id: 'farm:dia', valores: ['5'], msg: {} });
  await clicar('farm:hora', { tipo: 'menu', id: 'farm:hora', valores: ['20'], msg: {} });
  await clicar('farm:meu coletiva', { tipo: 'botao', id: 'farm:meu', uid: 'u2', msg: {} });
  const ent = await db.one('SELECT id FROM entregas_farm LIMIT 1');
  await clicar('farm:invalidar', { tipo: 'botao', id: `farm:invalidar:${ent.id}`, msg: { id: 'mx', components: [{ toJSON: () => ({ type: 17, components: [{ type: 10, content: 'x' }, { type: 1, components: [{ type: 2, style: 4, custom_id: 'a', label: 'b' }] }] }) }] } });
  for (const r of ['farm:ranking', 'farm:remover', 'farm:publicar', 'farm:resetar']) await clicar(r, { tipo: 'botao', id: r, msg: {} });
  await clicar('farm:publicar_ok', { tipo: 'menu', id: 'farm:publicar_ok', valores: ['c-vit'], msg: {} });
  const vit = enviados.filter(e => e.id === 'c-vit').pop()?.p;
  assert(vit?.files?.[0]?.name === 'farm.jpg' && JSON.stringify(vit.components).includes('attachment://farm.jpg'), 'vitrine do farm sem imagem');
  await clicar('farm:publicar_ok sem anexo', { tipo: 'menu', id: 'farm:publicar_ok', valores: ['c-semanexo-farm'], msg: {} });
  assert(enviados.some(e => e.id === 'c-semanexo-farm' && !e.p.files), 'vitrine não caiu para texto sem permissão de anexo');
  await clicar('farm:resetar_ok', { tipo: 'botao', id: 'farm:resetar_ok', msg: {} });

  // Plantão
  await clicar('plantao:assumir', { tipo: 'botao', id: 'btn_plantao_iniciar', msg: {} });
  await clicar('plantao:assumir_ok', { tipo: 'menu', id: 'plantao:assumir_ok', valores: ['Liderança'], msg: {} });
  await clicar('plantao:agendar', { tipo: 'botao', id: 'plantao:agendar', msg: {} });
  i = await clicar('plantao:agendar_funcao', { tipo: 'menu', id: 'plantao:agendar_funcao', valores: ['Gerência'], msg: {} });
  const menuHoras = i.resp[0][1].components[0].components.find(c => c.type === 1).components[0];
  await clicar('plantao:agendar_ok', { tipo: 'menu', id: menuHoras.custom_id, valores: menuHoras.options.slice(0, 3).map(o => o.value), msg: {} });
  i = await clicar('plantao:encerrar', { tipo: 'botao', id: 'plantao:encerrar', msg: {} });
  const ag = await db.rows("SELECT id FROM plantao WHERE status = 'agendado'");
  await clicar('plantao:cancelar', { tipo: 'menu', id: 'plantao:cancelar', valores: [String(ag[0].id)], msg: {} });
  await clicar('plantao:publicar_ok', { tipo: 'menu', id: 'plantao:publicar_ok', valores: ['c-esc'], msg: {} });
  await clicar('plantao:visual_ok', { tipo: 'modal', id: 'plantao:visual_ok', campos: { desc: 'Escala da liderança', banner: 'https://img/x.png' }, msg: {} });
  i = await clicar('plantao membro sem cargo', { tipo: 'botao', id: 'plantao:assumir', uid: 'u3', msg: {} });
  assert(texto(i).includes('Acesso restrito'));

  // Tribunal
  await clicar('ctx Aplicar Multa', { tipo: 'contexto', comando: 'Aplicar Multa', alvo: 'u2' });
  await clicar('tribunal multa', { tipo: 'modal', id: 'tribunal:aplicar:multa:u2', campos: { valor: '50.000', motivo: 'Atirou em aliado' } });
  await clicar('tribunal advertência', { tipo: 'modal', id: 'tribunal:aplicar:advertencia:u2', campos: { motivo: 'Faltou à reunião' } });
  i = await clicar('tribunal suspensão', { tipo: 'modal', id: 'tribunal:aplicar:suspensao:u2', campos: { motivo: 'Reincidente', horas: '24' } });
  assert(membros.get('u2').roles.cache.has('r3'), 'cargo de suspenso não aplicado');
  i = await clicar('ctx Dossiê', { tipo: 'contexto', comando: 'Dossiê', alvo: 'u2' });
  assert(texto(i).includes('suspenso'));
  const susp = await db.one("SELECT id FROM conduta WHERE tipo = 'suspensao'");
  await clicar('tribunal:revogar', { tipo: 'botao', id: `tribunal:revogar:${susp.id}`, msg: {} });
  assert(!membros.get('u2').roles.cache.has('r3'), 'cargo de suspenso não removido');
  await clicar('tribunal suspensão 2', { tipo: 'modal', id: 'tribunal:aplicar:suspensao:u2', campos: { motivo: 'Teste de expiração', horas: '6' } });
  await db.query("UPDATE conduta SET expira_em = NOW() - INTERVAL '1 minute' WHERE ativa = true AND tipo = 'suspensao'");
  i = await clicar('tribunal auto-punição', { tipo: 'modal', id: 'tribunal:aplicar:advertencia:u1', campos: { motivo: 'teste' } });
  assert(texto(i).includes('em si mesmo'));
  await clicar('tribunal:buscar_ok', { tipo: 'menu', id: 'tribunal:buscar_ok', valores: ['u3'], msg: {} });
  i = await clicar('tribunal membro comum', { tipo: 'contexto', comando: 'Advertir', alvo: 'u1', uid: 'u3' });
  assert(texto(i).includes('Acesso restrito'), 'membro comum conseguiu punir');

  // XP, tags, faq, alianças, alerta
  const xpMod = router.modulos.find(m => m.nome === 'xp');
  await xpMod.eventos.messageCreate({ guildId: 'g1', author: membros.get('u2').user, system: false });
  await clicar('/perfil', { tipo: 'comando', comando: 'perfil', alvo: 'u2' });
  await clicar('xp:publicar', { tipo: 'botao', id: 'xp:publicar', msg: {} });
  await clicar('tags:nova_cargo', { tipo: 'menu', id: 'tags:nova_cargo', valores: ['r1'], msg: {} });
  await clicar('tags:nova_ok', { tipo: 'modal', id: 'tags:nova_ok:r1', campos: { tag: 'LDR' }, msg: {} });
  await clicar('tags:sincronizar', { tipo: 'botao', id: 'tags:sincronizar', msg: {} });
  assert.equal(membros.get('u1').nickname, '[LDR] Chefe');
  await clicar('tags:remover', { tipo: 'botao', id: 'tags:remover', msg: {} });
  await clicar('faq:nova_ok', { tipo: 'modal', id: 'faq:nova_ok', campos: { chave: 'ip', resposta: 'connect cidade.exemplo' }, msg: {} });
  const faqMod = router.modulos.find(m => m.nome === 'faq');
  let respondeu = null;
  await faqMod.eventos.messageCreate({ guildId: 'g1', channelId: 'c1', author: { bot: false }, content: 'qual o IP?', reply: async (p) => { respondeu = p; } });
  assert(JSON.stringify(respondeu?.components || []).includes('connect') && JSON.stringify(respondeu.components).includes('Resposta autom'), 'FAQ não respondeu em cartão');
  respondeu = null;
  await faqMod.eventos.messageCreate({ guildId: 'g1', channelId: 'c2', author: { bot: false }, content: 'ship de carros', reply: async (p) => { respondeu = p; } });
  assert(!respondeu, 'FAQ respondeu palavra dentro de outra');
  await clicar('faq:alternar', { tipo: 'botao', id: 'faq:alternar', msg: {} });
  // Identidade do bot por servidor (Premium): painel, edição com imagem, validação, restauração e bloqueio de não-admin
  i = await clicar('identidade:abrir', { tipo: 'menu', id: 'qg:ir', valores: ['identidade'], msg: {} });
  assert(texto(i).includes('Como o bot aparece aqui') && texto(i).includes('identidade:editar'), 'painel de identidade não abriu');
  const fetchReal = global.fetch;
  global.fetch = async () => ({ ok: true, arrayBuffer: async () => new Uint8Array([137, 80, 78, 71]).buffer });
  await clicar('identidade:salvar', { tipo: 'modal', id: 'identidade:salvar', campos: { nome: 'Sentinela Norte', bio: 'Guardião da facção', avatar: [{ url: 'https://cdn/a.png', size: 1000, contentType: 'image/png' }] }, msg: {} });
  global.fetch = fetchReal;
  const ed = editadosMe.at(-1);
  assert(ed && ed.nick === 'Sentinela Norte' && ed.bio === 'Guardião da facção' && Buffer.isBuffer(ed.avatar), 'identidade não aplicou nome/bio/foto');
  i = await clicar('identidade:salvar arquivo ruim', { tipo: 'modal', id: 'identidade:salvar', campos: { nome: 'X', banner: [{ url: 'https://cdn/b.exe', size: 10, contentType: 'application/x-msdownload' }] }, msg: {} });
  assert(texto(i).includes('imagem'), 'identidade aceitou arquivo que não é imagem');
  await clicar('identidade:restaurar', { tipo: 'botao', id: 'identidade:restaurar', msg: {} });
  assert(editadosMe.length === 1, 'restaurar não respeitou a espera entre trocas');
  // com apelido definido, a assinatura dos painéis e vitrines vira o nome do bot naquele servidor
  guild.members.me.nickname = 'Sentinela Norte';
  let antesMarca = enviados.length;
  await clicar('divulgar com identidade', { tipo: 'botao', id: 'divulgar:aqui', msg: {} });
  const postMarca = JSON.stringify(enviados.slice(antesMarca).find(e => e.id === 'c-atual')?.p.components || []);
  assert(postMarca.includes('Sentinela Norte') && !postMarca.includes('Koda Studios'), 'assinatura não seguiu a identidade do servidor');
  guild.members.me.nickname = null;
  antesMarca = enviados.length;
  await clicar('divulgar sem identidade', { tipo: 'botao', id: 'divulgar:aqui', msg: {} });
  assert(JSON.stringify(enviados.slice(antesMarca).find(e => e.id === 'c-atual')?.p.components || []).includes('KodaFive • Koda Studios'), 'assinatura padrão sumiu');
  // Permissões do bot: painel, pré-checagem antes de publicar e filtro de tipo nos uploads
  const { PermissionFlagsBits: PB } = require('discord.js');
  const semEnviar = { has: (b) => b !== PB.SendMessages };
  guild.channels = { cache: new Map([['c-sem', { id: 'c-sem', isThread: () => false, permissionsFor: () => semEnviar }], ['c-ok', { id: 'c-ok', isThread: () => false, permissionsFor: () => ({ has: () => true }) }]]) };
  guild.members.me.permissions = { has: (b) => b !== PB.BanMembers };
  guild.members.me.roles = { highest: { position: 5 } };
  assert.deepEqual(require('../src/core/permbot').faltaNoCanal(guild, 'c-sem'), ['Enviar mensagens']);
  assert.deepEqual(require('../src/core/permbot').faltaNoCanal(guild, 'c-ok'), []);
  assert.equal(require('../src/core/permbot').faltaNoCanal(guild, 'c-desconhecido'), null, 'canal desconhecido não pode bloquear');
  antesMarca = enviados.length;
  i = await clicar('aliancas:publicar_ok sem permissão', { tipo: 'menu', id: 'aliancas:publicar_ok', valores: ['c-sem'], msg: {} });
  assert(texto(i).includes('Enviar mensagens') && !enviados.slice(antesMarca).some(e => e.id === 'c-sem'), 'publicou em canal sem permissão');
  i = await clicar('permissoes:painel', { tipo: 'botao', id: 'permissoes:painel', msg: {} });
  assert(texto(i).includes('Permissões do bot') && texto(i).includes('Banir membros') && texto(i).includes('falta'), 'painel de permissões não apontou o que falta');
  assert(JSON.stringify(require('../src/ui/kit').campoArquivo({ id: 'x', rotulo: 'y', tipos: 'image' })).includes('"file_types":["image"]'), 'campoArquivo sem file_types');
  delete guild.channels; guild.members.me.permissions = undefined; guild.members.me.roles = undefined;
  // DMs e webhook do desenvolvedor no cartão padrão
  const dmCard = JSON.stringify(require('../src/ui/dm').cartaoDM({ modulo: 'rh', emoji: 'X', titulo: 'Ficha aprovada', guild, faccao: 'Família Teste', texto: 'ok' }).components);
  assert(dmCard.includes('Ficha aprovada') && dmCard.includes('"type":11') && dmCard.includes('Família Teste'), 'cartão de DM fora do padrão');
  const wh = require('../src/core/log').cartaoWebhook({ title: 'Premium ativado', description: 'x', color: 1, thumbnail: { url: 'https://i/x.png' } });
  assert(wh.type === 17 && JSON.stringify(wh).includes('Premium ativado') && JSON.stringify(wh).includes('"type":11'), 'cartão do webhook fora do padrão');
  const av = require('../src/ui/kit').aviso('erro', 'falhou');
  assert(JSON.stringify(av.components).includes('Não foi possível concluir'), 'aviso sem título padrão');
  // Logs com o cartão padrão (foto, título do evento, detalhes e hora)
  const logPonto = enviados.filter(e => e.id === 'c-ponto').map(e => JSON.stringify(e.p.components));
  assert(logPonto.some(t => t.includes('Entrou em serviço') && t.includes('"type":11')) && logPonto.some(t => t.includes('Saiu de serviço') && t.includes('Duração')), 'log do ponto fora do cartão padrão');
  assert(enviados.some(e => e.id === 'c-plog' && JSON.stringify(e.p.components).includes('Assumiu o plantão')), 'log do plantão fora do cartão padrão');
  assert(enviados.some(e => e.id === 'c-trib' && JSON.stringify(e.p.components).includes('encerrada')), 'log de suspensão encerrada fora do cartão padrão');
  // Ideia 5: caixas de seleção na ficha (perfil gravado) | 6: contagem por cargo | 8/11: Ver ficha e busca de mensagens
  const fichaPerfil = await db.one("SELECT respostas FROM recrutamento WHERE guild_id = 'g1' AND user_id = 'u2' ORDER BY id LIMIT 1");
  assert(fichaPerfil?.respostas?.faccao_antes === 'sim' && fichaPerfil.respostas.perfil?.includes('mic'), 'ficha não gravou as caixas marcadas');
  assert(JSON.stringify(require('../src/ui/kit').campoMarcar({ id: 'p', rotulo: 'x', opcoes: [{ valor: 'a', rotulo: 'A' }] })).includes('"type":22'), 'campoMarcar fora do padrão');
  client.rest = { get: async (rota) => {
    if (rota.endsWith('/roles/member-counts')) return { r1: 1, r2: 3 };
    if (rota.endsWith('/messages/search')) return { total_results: 1, messages: [[{ id: 'm1', channel_id: 'c1', author: { id: 'u2' }, content: 'quem quer farmar?', timestamp: new Date().toISOString() }]] };
    throw new Error('rota inesperada ' + rota);
  } };
  assert.deepEqual(await require('../src/core/discord').contagemCargos({ id: 'g-novo', client }), { r1: 1, r2: 3 });
  i = await clicar('Últimas mensagens', { tipo: 'contexto', comando: 'Últimas mensagens', alvo: 'u2' });
  assert(texto(i).includes('quem quer farmar?') && texto(i).includes('channels/g1/c1/m1'), 'busca de mensagens não listou o resultado');
  i = await clicar('Últimas mensagens por não-liderança', { tipo: 'contexto', comando: 'Últimas mensagens', alvo: 'u1', uid: 'u2' });
  assert(texto(i).includes('Acesso restrito'), 'busca aberta para membro comum');
  i = await clicar('Ver ficha', { tipo: 'contexto', comando: 'Ver ficha', alvo: 'u2' });
  assert(texto(i).includes('Ficha #') && texto(i).includes('Jogo com microfone'), 'Ver ficha não mostrou a ficha com o perfil');
  delete client.rest;
  i = await clicar('identidade por não-admin', { tipo: 'botao', id: 'identidade:editar', uid: 'u2', msg: {} });
  assert(texto(i).includes('Acesso restrito'), 'identidade aberta para não-admin');
  await clicar('aliancas:nova_ok', { tipo: 'modal', id: 'aliancas:nova_ok:alianca', campos: { nome: 'Os Bravos', desc: 'Parceiros desde 2025', icone: '' }, msg: {} });
  await clicar('aliancas:nova_ok rival', { tipo: 'modal', id: 'aliancas:nova_ok:rival', campos: { nome: 'Os Outros', desc: '', icone: 'https://img/b.png' }, msg: {} });
  await clicar('aliancas:publicar_ok', { tipo: 'menu', id: 'aliancas:publicar_ok', valores: ['c-al'], msg: {} });
  await clicar('alerta:disparar', { tipo: 'botao', id: 'alerta:disparar', msg: {} });
  await clicar('alerta:enviar', { tipo: 'modal', id: 'alerta:enviar', campos: { titulo: 'Reunião', texto: 'Agora no QG', nivel: 'guerra' }, msg: {} });

  // Expurgo, sugestões, boletim, organograma, saúde
  await clicar('expurgo:dias', { tipo: 'menu', id: 'expurgo:dias:dias_sem_farm', valores: ['0'], msg: {} });
  await clicar('expurgo:salvar', { tipo: 'menu', id: 'expurgo:salvar:cargo_manter_id', valores: ['r1'], msg: {} });
  await clicar('expurgo:cargos', { tipo: 'menu', id: 'expurgo:cargos', valores: ['canal_log_id'], msg: {} });
  await clicar('expurgo:alternar', { tipo: 'botao', id: 'expurgo:alternar', msg: {} });
  i = await clicar('expurgo:simular', { tipo: 'botao', id: 'expurgo:simular', msg: {} });
  assert(texto(i).includes('<@u3>'), 'expurgo não achou o inativo');
  await clicar('expurgo:rodar', { tipo: 'botao', id: 'expurgo:rodar', msg: {} });
  assert(await db.one("SELECT avisado_em FROM expurgo_estado WHERE user_id = 'u3'"), 'aviso não registrado');
  // Lista de inativos: avisar um, avisar todos, expurgar com confirmação
  i = await clicar('expurgo:inativos', { tipo: 'botao', id: 'expurgo:inativos:7:0', msg: {} });
  assert(texto(i).includes('<@u3>') && !texto(i).includes('<@u1>'), 'lista de inativos errada (imune apareceu ou inativo sumiu)');
  await clicar('expurgo:inativos_dias', { tipo: 'menu', id: 'expurgo:inativos_dias', valores: ['60'], msg: {} });
  i = await clicar('expurgo:avisar1 repetido', { tipo: 'botao', id: 'expurgo:avisar1:u3:3:0', msg: {} });
  assert(texto(i).includes('já foi avisado'), 'avisou duas vezes no mesmo dia');
  await db.query("DELETE FROM expurgo_estado WHERE user_id = 'u3'");
  i = await clicar('expurgo:avisar1', { tipo: 'botao', id: 'expurgo:avisar1:u3:3:0', msg: {} });
  assert(texto(i).includes('Aviso enviado para <@u3>'), 'aviso individual não saiu');
  await db.query("DELETE FROM expurgo_estado WHERE user_id = 'u3'");
  i = await clicar('expurgo:avisartodos', { tipo: 'botao', id: 'expurgo:avisartodos:60', msg: {} });
  assert(texto(i).includes('Aviso entregue para'), 'avisar todos não respondeu');
  i = await clicar('expurgo:remover1', { tipo: 'botao', id: 'expurgo:remover1:u3:3:0', msg: {} });
  assert(texto(i).includes('expurgo:remover_ok:u3'), 'confirmação do expurgo manual não apareceu');
  i = await clicar('expurgo:remover_ok', { tipo: 'botao', id: 'expurgo:remover_ok:u3:3:0', msg: {} });
  assert(texto(i).includes('foi expurgado') && !membros.get('u3').roles.cache.has('r2'), 'expurgo manual não tirou o cargo');
  membros.get('u3').roles.cache.set('r2', roles.get('r2')); // devolve para os próximos testes
  await db.query("DELETE FROM expurgo_estado WHERE user_id = 'u3'");
  console.log('✔ lista de inativos');
  await clicar('sugestoes:canal', { tipo: 'menu', id: 'sugestoes:canal', valores: ['c-sug'], msg: {} });
  await clicar('sugestoes:abrir', { tipo: 'botao', id: 'btn_enviar_sugestao', uid: 'u2', msg: {} });
  await clicar('sugestoes:enviar', { tipo: 'modal', id: 'sugestoes:enviar', uid: 'u2', campos: { titulo: 'Mais carros', desc: 'Precisamos de mais carros blindados.' } });
  const sug = await db.one('SELECT id FROM sugestoes LIMIT 1');
  await clicar('sugestoes:analise', { tipo: 'botao', id: `btn_sug_analisar_${sug.id}`, msg: {} });
  await clicar('sugestoes:aprovar', { tipo: 'botao', id: `sugestoes:decidir:aprovada:${sug.id}`, msg: {} });
  await clicar('sugestoes:publicar_ok', { tipo: 'menu', id: 'sugestoes:publicar_ok', valores: ['c-sp'], msg: {} });
  i = await clicar('boletim:previa', { tipo: 'botao', id: 'boletim:previa', msg: {} });
  assert(i.resp.some(([, p]) => p?.files?.[0]?.name === 'boletim.png' && Buffer.isBuffer(p.files[0].attachment)), 'prévia do boletim sem card em imagem');
  i = await clicar('boletim:cards', { tipo: 'botao', id: 'boletim:cards', msg: {} });
  assert(i.resp.some(([, p]) => p?.files?.length === 2), 'boletim:cards sem feed + story');
  await clicar('boletim:agora', { tipo: 'botao', id: 'boletim:agora', msg: {} });
  assert(enviados.filter(e => e.id === 'c-bol').pop()?.p?.files?.length === 1, 'boletim publicado sem imagem');
  await clicar('boletim:alternar', { tipo: 'botao', id: 'boletim:alternar', msg: {} });
  await clicar('organo:cargos', { tipo: 'menu', id: 'organo:cargos', valores: ['r1', 'r2'], msg: {} });
  await clicar('organo:publicar_ok', { tipo: 'menu', id: 'organo:publicar_ok', valores: ['c-org'], msg: {} });
  i = await clicar('saude:painel', { tipo: 'botao', id: 'saude:painel', msg: {} });

  // Rede KodaFive
  const rede = router.modulos.find(m => m.nome === 'rede');
  await clicar('rede:entrar', { tipo: 'botao', id: 'rede:entrar', msg: {} });
  i = await clicar('rede:entrar_ok servidor pequeno', { tipo: 'botao', id: 'rede:entrar_ok', msg: {} });
  assert(texto(i).includes('pelo menos 15 membros'), 'servidor pequeno entrou na rede');
  rede.LIMITES.minMembros = 2;
  i = await clicar('rede:entrar_ok sem canal', { tipo: 'botao', id: 'rede:entrar_ok', msg: {} });
  assert(texto(i).includes('canal dos alertas'), 'entrou na rede sem canal');
  await clicar('rede:canal entrar', { tipo: 'menu', id: 'rede:canal:entrar', valores: ['c-rede'], msg: {} });
  i = await clicar('rede:entrar_ok', { tipo: 'botao', id: 'rede:entrar_ok', msg: {} });
  assert(texto(i).includes('Bem-vindos à rede'));
  i = await clicar('rede:consultar_ok limpo', { tipo: 'menu', id: 'rede:consultar_ok', valores: ['u3'], msg: {} });
  assert(texto(i).includes('Nada consta'));
  i = await clicar('ctx Expulsar', { tipo: 'contexto', comando: 'Expulsar', alvo: 'u3' });
  assert(texto(i).includes('Compartilhar na Rede'), 'modal de expulsão sem a opção da rede');
  i = await clicar('tribunal expulsão + rede', { tipo: 'modal', id: 'tribunal:aplicar:expulsao:u3',
    campos: { motivo: 'Vazou a localização do QG', acao: 'cargos', rede: 'traicao', resumo: 'passou o QG pro <@99> https://golpe.exemplo/x' } });
  assert(texto(i).includes('Registrado na Rede'), 'expulsão não registrou na rede');
  assert.equal(membros.get('u3').roles.cache.size, 0, 'cargos não retirados na expulsão');
  const reg = await db.one("SELECT * FROM rede_registros WHERE user_id = 'u3'");
  assert(reg && !/https|<@|golpe\.exemplo/.test(reg.resumo), `resumo não foi limpo: ${reg?.resumo}`);
  i = await clicar('rede registro duplicado', { tipo: 'modal', id: 'rede:registrar_ok:u3', campos: { categoria: 'golpe', resumo: '' } });
  assert(texto(i).includes('já tem um registro ativo'), 'registro duplicado passou');
  i = await clicar('rede registro de estranho', { tipo: 'modal', id: 'rede:registrar_ok:u9', campos: { categoria: 'traicao', resumo: '' } });
  assert(texto(i).includes('já passou pela facção'), 'registrou quem nunca passou pela facção');
  i = await clicar('rede outro sem resumo', { tipo: 'modal', id: 'rede:registrar_ok:u2', campos: { categoria: 'outro', resumo: '' } });
  assert(texto(i).includes('resumo curto'));
  const vista = await rede.consultar('u3', 'g-outra');
  assert(vista.total === 1 && !JSON.stringify(vista).includes('g1'), 'a origem do registro vazou para outra facção');
  // alertas: entrada no servidor, ficha de alistamento e dossiê
  const antes = enviados.length;
  await rede.eventos.guildMemberAdd(membros.get('u3'));
  assert(enviados.slice(antes).some(e => e.id === 'c-rede' && JSON.stringify(e.p).includes('Alerta da Rede')), 'alerta de entrada não enviado');
  await clicar('rh:enviar registrado', { tipo: 'modal', id: 'rh:enviar', uid: 'u3', campos: { nome: 'Zé', passaporte: '9', exp: 'Quero voltar pra facção', perfil: ['antes'] } });
  assert(JSON.stringify(enviados.filter(e => e.id === 'c-rh').pop().p).includes('Candidato registrado'), 'ficha sem alerta da rede');
  i = await clicar('dossiê com alerta', { tipo: 'botao', id: 'tribunal:dossie:u3', msg: {} });
  assert(texto(i).includes('Alerta da Rede') && texto(i).includes('expulsões'));
  i = await clicar('rede:varrer', { tipo: 'botao', id: 'rede:varrer', msg: {} });
  assert(texto(i).includes('<@u3>'), 'varredura não achou o registrado');
  await clicar('rede:nossos', { tipo: 'botao', id: 'rede:nossos', msg: {} });
  // a pessoa registrada contesta por DM; o dev decide
  i = await clicar('/rede', { tipo: 'comando', comando: 'rede', uid: 'u3' });
  assert(texto(i).includes(`Contestar #${reg.id}`));
  i = await clicar('rede contestar alheio', { tipo: 'botao', id: `rede:contestar:${reg.id}`, uid: 'u2', dm: true, msg: {} });
  assert(texto(i).includes('não existe mais'), 'contestou registro de outra pessoa');
  i = await clicar('rede contestar DM', { tipo: 'botao', id: `rede:contestar:${reg.id}`, uid: 'u3', dm: true, msg: {} });
  assert(i.resp[0][0] === 'modal', 'contestação por DM não abriu o formulário');
  await clicar('rede contestar_ok DM', { tipo: 'modal', id: `rede:contestar_ok:${reg.id}`, uid: 'u3', dm: true, campos: { texto: 'Eu nunca passei a localização, foi outro membro. Tenho o clipe.' } });
  assert.equal((await db.one('SELECT status FROM rede_registros WHERE id = $1', [reg.id])).status, 'contestado');
  i = await clicar('rede contestar 2x', { tipo: 'botao', id: `rede:contestar:${reg.id}`, uid: 'u3', dm: true, msg: {} });
  assert(texto(i).includes('em análise'));
  i = await clicar('dm comum', { tipo: 'botao', id: 'qg:home', dm: true, msg: {} });
  assert(texto(i).includes('dentro dos servidores'));
  await clicar('/dev rede', { tipo: 'botao', id: 'rede:dev', msg: {} });
  const cont = await db.one('SELECT id FROM rede_contestacoes LIMIT 1');
  i = await clicar('rede:dev_cont', { tipo: 'menu', id: 'rede:dev_cont', valores: [String(cont.id)], msg: {} });
  assert(texto(i).includes('só o dev vê'));
  i = await clicar('rede dev por não-dev', { tipo: 'menu', id: 'rede:dev_cont', valores: [String(cont.id)], uid: 'u2', msg: {} });
  assert(texto(i).includes('Acesso restrito'));
  await clicar('rede:dev_decidir negar', { tipo: 'botao', id: `rede:dev_decidir:${cont.id}:negar`, msg: {} });
  assert.equal((await db.one('SELECT status FROM rede_registros WHERE id = $1', [reg.id])).status, 'ativo');
  // limite diário, expulsão com kick/ban, retirar, sair e bloqueio
  rede.LIMITES.porDia = 1;
  i = await clicar('rede limite diário', { tipo: 'modal', id: 'rede:registrar_ok:u2', campos: { categoria: 'golpe', resumo: '' } });
  assert(texto(i).includes('Limite de 1'), 'limite diário não barrou');
  rede.LIMITES.porDia = 5;
  await clicar('tribunal expulsão kick', { tipo: 'modal', id: 'tribunal:aplicar:expulsao:u3', campos: { motivo: 'Reincidente', acao: 'kick', rede: 'nao' } });
  assert(membros.get('u3').expulso, 'kick não aplicado');
  await clicar('tribunal expulsão ban fora do servidor', { tipo: 'modal', id: 'tribunal:aplicar:expulsao:u9', campos: { motivo: 'Ban preventivo', acao: 'ban' } });
  assert(banidos.has('u9'), 'ban não aplicado');
  await clicar('rede:retirar', { tipo: 'menu', id: 'rede:retirar', valores: [String(reg.id)], msg: {} });
  assert(!(await rede.consultar('u3')).total, 'registro retirado continua valendo');
  await clicar('rede:sair', { tipo: 'botao', id: 'rede:sair', msg: {} });
  await clicar('rede:sair_ok', { tipo: 'botao', id: 'rede:sair_ok', msg: {} });
  assert(!(await rede.participa('g1')));
  await clicar('rede:dev_bloquear', { tipo: 'menu', id: 'rede:dev_bloquear', valores: ['g1'], msg: {} });
  i = await clicar('rede painel bloqueado', { tipo: 'menu', id: 'qg:ir', valores: ['rede'], msg: {} });
  assert(texto(i).includes('foi removida da rede'));
  await clicar('rede:dev_bloquear liberar', { tipo: 'menu', id: 'rede:dev_bloquear', valores: ['g1'], msg: {} });
  console.log('✔ rede KodaFive');

  // Promoção automática
  const promo = router.modulos.find(m => m.nome === 'promocao');
  i = await clicar('promocao ligar sem canal', { tipo: 'botao', id: 'promocao:alternar', msg: {} });
  assert(texto(i).includes('canal das sugestões'));
  await clicar('promocao:config canal', { tipo: 'menu', id: 'promocao:config', valores: ['canal_id'], msg: {} });
  await clicar('promocao:salvar_cfg canal', { tipo: 'menu', id: 'promocao:salvar_cfg:canal_id', valores: ['c-promo'], msg: {} });
  await clicar('promocao:salvar_cfg anúncio', { tipo: 'menu', id: 'promocao:salvar_cfg:canal_anuncio_id', valores: ['c-anuncio'], msg: {} });
  await clicar('promocao:config anúncio', { tipo: 'menu', id: 'promocao:config', valores: ['canal_anuncio_id'], msg: {} });
  await clicar('promocao:nova', { tipo: 'botao', id: 'promocao:nova', msg: {} });
  await clicar('promocao:nova_de', { tipo: 'menu', id: 'promocao:nova_de', valores: ['r2'], msg: {} });
  i = await clicar('promocao:nova_para mesmo cargo', { tipo: 'menu', id: 'promocao:nova_para:r2', valores: ['r2'], msg: {} });
  assert(texto(i).includes('diferente do atual'));
  i = await clicar('promocao:nova_para', { tipo: 'menu', id: 'promocao:nova_para:r2', valores: ['r4'], msg: {} });
  assert(i.resp[0][0] === 'modal', 'modal de metas não abriu');
  i = await clicar('promocao:salvar sem metas', { tipo: 'modal', id: 'promocao:salvar:r2:r4', campos: { horas: '', farm: '', nivel: '', dias: '', conduta: 'limpa' }, msg: {} });
  assert(texto(i).includes('pelo menos uma meta'));
  await clicar('promocao:salvar', { tipo: 'modal', id: 'promocao:salvar:r2:r4', campos: { horas: '', farm: '', nivel: '1', dias: '30', conduta: 'limpa' }, msg: {} });
  const regra = await db.one("SELECT * FROM promo_regras WHERE cargo_de_id = 'r2'");
  assert(regra && regra.dias_min === 30 && regra.nivel_min === 1, 'regra não salva');
  i = await clicar('promocao:simular', { tipo: 'botao', id: 'promocao:simular', msg: {} });
  assert(texto(i).includes('<@u1>') && texto(i).includes('Quase lá'), 'simulação sem os candidatos');
  i = await clicar('promocao:regra', { tipo: 'menu', id: 'promocao:regra', valores: [String(regra.id)], msg: {} });
  assert(texto(i).includes('Mais perto de subir'));
  await clicar('promocao ligar', { tipo: 'botao', id: 'promocao:alternar', msg: {} });
  i = await clicar('promocao:verificar', { tipo: 'botao', id: 'promocao:verificar', msg: {} });
  assert(texto(i).includes('sugestão enviada'), 'sugestão não enviada');
  assert(JSON.stringify(enviados.filter(e => e.id === 'c-promo').pop().p).includes('Pronto para promoção'));
  i = await clicar('promocao:verificar de novo', { tipo: 'botao', id: 'promocao:verificar', msg: {} });
  assert(texto(i).includes('Ninguém novo'), 'sugestão duplicada');
  const sug1 = await db.one("SELECT id FROM promo_sugestoes WHERE user_id = 'u1'");
  i = await clicar('promocao:promover sem permissão', { tipo: 'botao', id: `promocao:promover:${sug1.id}`, uid: 'u2', msg: {} });
  assert(texto(i).includes('Acesso restrito'), 'membro comum promoveu');
  i = await clicar('promocao:promover', { tipo: 'botao', id: `promocao:promover:${sug1.id}`, msg: {} });
  assert(membros.get('u1').roles.cache.has('r4') && !membros.get('u1').roles.cache.has('r2'), 'cargos da promoção errados');
  assert(enviados.some(e => e.id === 'c-anuncio'), 'anúncio público não enviado');
  i = await clicar('promocao:promover 2x', { tipo: 'botao', id: `promocao:promover:${sug1.id}`, msg: {} });
  assert(texto(i).includes('já foi decidida'));
  i = await clicar('/perfil com progresso', { tipo: 'comando', comando: 'perfil', uid: 'u2' });
  assert(texto(i).includes('Rumo a'), '/perfil sem progresso da promoção');
  assert(i.resp.some(([, p]) => p?.files?.[0]?.name === 'perfil.jpg'), '/perfil sem cartão em imagem');
  for (const aba of ['conquistas', 'historico', 'ranking', 'perfil', 'inexistente']) {
    i = await clicar(`xp:aba ${aba}`, { tipo: 'botao', id: `xp:aba:u2:${aba}`, msg: {} });
    const p = i.resp[i.resp.length - 1][1];
    assert(aba === 'perfil' || aba === 'inexistente' ? p.files?.length === 1 : (Array.isArray(p.attachments) && !p.files), `aba ${aba} com anexos errados`);
  }
  i = await clicar('xp:aba membro sumido', { tipo: 'botao', id: 'xp:aba:u999:perfil', msg: {} });
  assert(texto(i).includes('Não encontrei'), 'aba de membro inexistente não avisou');
  i = await clicar('dossiê com promoções', { tipo: 'botao', id: 'tribunal:dossie:u1', msg: {} });
  assert(texto(i).includes('Promoções'));
  await clicar('promocao:editar', { tipo: 'botao', id: `promocao:editar:${regra.id}`, msg: {} });
  await clicar('promocao:salvar ignorar conduta', { tipo: 'modal', id: 'promocao:salvar:r2:r4', campos: { horas: '', farm: '', nivel: '1', dias: '30', conduta: 'ignorar' }, msg: {} });
  await clicar('promocao:verificar u2', { tipo: 'botao', id: 'promocao:verificar', msg: {} });
  let sug2 = await db.one("SELECT id FROM promo_sugestoes WHERE user_id = 'u2' AND status = 'pendente'");
  assert(sug2, 'u2 não foi sugerido com conduta ignorada');
  await clicar('promocao:adiar', { tipo: 'botao', id: `promocao:adiar:${sug2.id}`, msg: {} });
  i = await clicar('promocao:verificar adiado', { tipo: 'botao', id: 'promocao:verificar', msg: {} });
  assert(texto(i).includes('Ninguém novo'), 'adiado voltou antes do prazo');
  await db.query("UPDATE promo_sugestoes SET adiado_ate = NOW() - INTERVAL '1 minute' WHERE status = 'adiado'");
  await clicar('promocao:verificar após adiar', { tipo: 'botao', id: 'promocao:verificar', msg: {} });
  sug2 = await db.one("SELECT id FROM promo_sugestoes WHERE user_id = 'u2' AND status = 'pendente'");
  i = await clicar('promocao:recusar', { tipo: 'botao', id: `promocao:recusar:${sug2.id}`, msg: {} });
  assert(i.resp[0][0] === 'modal');
  await clicar('promocao:recusar_ok', { tipo: 'modal', id: `promocao:recusar_ok:${sug2.id}`, campos: { motivo: 'Ainda falta postura' }, msg: {} });
  i = await clicar('promocao:verificar recusado', { tipo: 'botao', id: 'promocao:verificar', msg: {} });
  assert(texto(i).includes('Ninguém novo'), 'recusado voltou antes de 30 dias');
  await db.query("UPDATE promo_sugestoes SET decidido_em = NOW() - INTERVAL '31 days' WHERE status = 'recusado'");
  await clicar('promocao:verificar após recusa', { tipo: 'botao', id: 'promocao:verificar', msg: {} });
  await promo.eventos.guildMemberRemove({ id: 'u2', guild, client });
  assert(!(await db.one("SELECT 1 AS x FROM promo_sugestoes WHERE user_id = 'u2' AND status = 'pendente'")), 'sugestão de quem saiu continuou pendente');
  // abas do painel: escada em imagem, regras, quase lá, histórico, pendentes
  i = await clicar('promocao:aba escada', { tipo: 'botao', id: 'promocao:aba:escada', msg: {} });
  assert(i.resp.some(([, p]) => p?.files?.[0]?.name === 'escada.jpg'), 'escada sem imagem');
  for (const aba of ['regras', 'quase', 'historico', 'xyz']) {
    i = await clicar(`promocao:aba ${aba}`, { tipo: 'botao', id: `promocao:aba:${aba}`, msg: {} });
    const p = i.resp[i.resp.length - 1][1];
    assert(aba === 'xyz' ? p.files?.length === 1 : Array.isArray(p.attachments) && !p.files, `aba ${aba} com anexos errados`);
  }
  i = await clicar('promocao:pendentes', { tipo: 'botao', id: 'promocao:pendentes', msg: {} });
  assert(texto(i).includes('Prontos para subir'), 'lista de pendentes não abriu');
  i = await clicar('promocao:aba por não-admin', { tipo: 'botao', id: 'promocao:aba:escada', uid: 'u2', msg: {} });
  assert(texto(i).includes('Acesso restrito'), 'painel da promoção aberto para membro comum');
  // imagem indisponível: escada em texto e /perfil em texto, sem erro
  paineisUI.FILA.max = 0;
  await db.query("INSERT INTO promo_sugestoes (guild_id, user_id, regra_id, cargo_de_id, cargo_para_id, metricas) VALUES ('g1','u3',$1,'r2','r4','{}') ON CONFLICT DO NOTHING", [regra.id]).catch(() => null);
  i = await clicar('promocao:verificar sem imagem', { tipo: 'botao', id: 'promocao:verificar', msg: {} });
  i = await clicar('promocao:aba escada sem imagem', { tipo: 'botao', id: 'promocao:aba:escada', msg: {} });
  const ultima = i.resp[i.resp.length - 1][1];
  assert(!ultima.files && JSON.stringify(ultima.components).includes('membros'), 'escada não caiu para texto');
  i = await clicar('/perfil sem imagem', { tipo: 'comando', comando: 'perfil', uid: 'u3' });
  assert(!i.resp.some(([, p]) => p?.files?.length) && texto(i).includes('XP acumulado'), '/perfil não caiu para texto');
  paineisUI.FILA.max = 120;
  await clicar('promocao:remover', { tipo: 'botao', id: `promocao:remover:${regra.id}`, msg: {} });
  i = await clicar('promocao:aba sem regras', { tipo: 'botao', id: 'promocao:aba:escada', msg: {} });
  assert(texto(i).includes('Comece pela primeira regra'), 'estado vazio da promoção não apareceu');
  console.log('✔ promoção automática');

  // Premium e dev
  await clicar('dev:gratis off', { tipo: 'botao', id: 'dev:gratis', msg: {} });
  i = await clicar('dev:chaves_ok', { tipo: 'modal', id: 'dev:chaves_ok', campos: { qtd: '2', dias: '30', usos: '1' } });
  const chave = texto(i).match(/KODA-[A-Z0-9]{5}-[A-Z0-9]{5}-[A-Z0-9]{5}/)[0];
  await clicar('vip:resgatar', { tipo: 'botao', id: 'vip:resgatar', msg: {} });
  i = await clicar('vip:enviar', { tipo: 'modal', id: 'vip:enviar', campos: { chave: chave.toLowerCase() } });
  assert(texto(i).includes('Premium ativado'), 'chave não ativou');
  i = await clicar('vip:enviar repetida', { tipo: 'modal', id: 'vip:enviar', campos: { chave } });
  assert(texto(i).includes('já foi utilizada'));
  await clicar('dev:servidores', { tipo: 'botao', id: 'dev:servidores:0', msg: {} });
  await clicar('dev:servidor', { tipo: 'menu', id: 'dev:servidor', valores: ['g1'], msg: {} });
  await clicar('dev:dar', { tipo: 'menu', id: 'dev:dar:g1', valores: ['0'], msg: {} });
  await clicar('dev:tirar', { tipo: 'botao', id: 'dev:tirar:g1', msg: {} });
  await clicar('dev:exportar_ok', { tipo: 'botao', id: 'dev:exportar_ok:g1', msg: {} });
  i = await clicar('dev por não-dev', { tipo: 'botao', id: 'dev:gratis', uid: 'u2', msg: {} });
  assert(texto(i).includes('Acesso restrito'));
  const devMod = router.modulos.find(m => m.nome === 'dev');

  // Ponte de Comando: todas as abas, com métricas de uso e histórico de servidores
  const usoCore = require('../src/core/uso');
  await usoCore.sincronizarServidores(client);
  await usoCore.servidorSaiu({ id: 'g-saiu', name: 'Facção Que Saiu', memberCount: 40 });
  await usoCore.descarregar();
  assert((await db.one('SELECT COUNT(*)::int AS n FROM uso_modulos')).n > 0, 'uso dos módulos não foi gravado');
  i = await clicar('/dev', { tipo: 'comando', comando: 'dev' });
  assert(texto(i).includes('Ponte') && texto(i).includes('Alertas'), 'ponte de comando incompleta');
  for (const id of ['dev:inicio:aba', 'dev:frota:membros:0:aba', 'dev:frota:ativos:0', 'dev:frota:parados:0', 'dev:premium:aba', 'dev:modulos:7', 'dev:modulos:90', 'dev:sistema:aba', 'dev:saidas:0']) {
    i = await clicar(id, { tipo: 'botao', id, msg: {} });
  }
  assert(texto(i).includes('Facção Que Saiu'), 'servidor que saiu não aparece');
  await clicar('dev:frota_ordem', { tipo: 'menu', id: 'dev:frota_ordem', valores: ['novos'], msg: {} });

  // Aviso de vencimento: 1 DM ao dono por validade, renovação pela DM só pelo dono
  await db.query("UPDATE server_config SET is_vip = true, vip_expira_em = NOW() + INTERVAL '2 days', vip_aviso_para = NULL WHERE guild_id = 'g1'");
  const vipMod = router.modulos.find(m => m.nome === 'vip');
  const dmsDono = [];
  const enviarOriginal = membros.get('u1').user.send;
  membros.get('u1').user.send = async (p) => { dmsDono.push(p); return {}; };
  let rv = await vipMod.avisarVencimentos(client);
  assert(rv.enviados === 1 && JSON.stringify(dmsDono).includes('vip:renovar_dm:g1'), 'DM de vencimento não saiu com botão');
  rv = await vipMod.avisarVencimentos(client);
  assert(rv.avisados === 0, 'aviso de vencimento repetiu');
  membros.get('u1').user.send = enviarOriginal;
  i = await clicar('dev:avisar_venc', { tipo: 'botao', id: 'dev:avisar_venc', msg: {} });
  assert(texto(i).includes('já foram avisados'), 'botão de avisar vencimentos');
  i = await clicar('vip:renovar_dm', { tipo: 'botao', id: 'vip:renovar_dm:g1', dm: true, msg: {} });
  assert(i.resp[0][0] === 'modal', 'renovar pela DM não abriu o formulário');
  const chave2 = devMod.gerarChave();
  await db.query('INSERT INTO vip_keys (key, dias_validade, usos_max) VALUES ($1, 30, 1)', [chave2]);
  i = await clicar('vip:enviar_dm por não-dono', { tipo: 'modal', id: 'vip:enviar_dm:g1', dm: true, uid: 'u2', campos: { chave: chave2 } });
  assert(texto(i).includes('Acesso restrito'), 'não-dono renovou pela DM');
  i = await clicar('vip:enviar_dm', { tipo: 'modal', id: 'vip:enviar_dm:g1', dm: true, campos: { chave: chave2 } });
  assert(texto(i).includes('Premium ativado'), 'renovação pela DM falhou');
  const vipDepois = await db.one("SELECT vip_expira_em > NOW() + INTERVAL '31 days' AS somou FROM server_config WHERE guild_id = 'g1'");
  assert(vipDepois.somou, 'renovação não somou ao tempo que restava');
  console.log('✔ ponte de comando e aviso de vencimento');

  const bk = await devMod.exportar('g1');
  bk.server_config.is_vip = true;
  await devMod.importar('g2', bk);
  assert(!(await db.one("SELECT is_vip FROM server_config WHERE guild_id = 'g2'")).is_vip, 'backup copiou Premium');
  // Laboratório: posta exemplos no canal atual, tudo desligado e sem menção
  await clicar('lab:inicio', { tipo: 'botao', id: 'lab:inicio', msg: {} });
  let antesLab = enviados.length;
  i = await clicar('lab:rodar 2', { tipo: 'menu', id: 'lab:rodar', valores: ['rede_alerta', 'promo_sugestao'], msg: {} });
  assert(texto(i).includes('2** testes enviados'), 'lab:rodar não confirmou');
  antesLab = enviados.length;
  i = await clicar('lab:tudo', { tipo: 'botao', id: 'lab:tudo', msg: {} });
  const labMods = router.modulos.find(m => m.nome === 'lab');
  const postsLab = enviados.slice(antesLab).filter(e => e.id === 'c-atual');
  assert(postsLab.length === Object.keys(labMods.TESTES).length, `lab:tudo postou ${postsLab.length}: ${texto(i).slice(0, 400)}`);
  for (const e of postsLab) {
    const j = JSON.stringify(e.p.components);
    assert(j.includes('Laboratório'), 'post do lab sem carimbo de teste');
    const ativos = []; (function ver(cs) { for (const c of cs || []) { if (c.custom_id && !c.disabled) ativos.push(c.custom_id); ver(c.components); if (c.accessory) ver([c.accessory]); } })(e.p.components);
    assert(!ativos.length, 'componente ativo num post do lab: ' + ativos.join(', '));
    assert(JSON.stringify(e.p.allowed_mentions) === '{"parse":[]}', 'post do lab pode mencionar');
  }
  assert(postsLab.some(e => e.p.files?.length === 2), 'lab sem cards do boletim');
  i = await clicar('lab:dm', { tipo: 'botao', id: 'lab:dm', msg: {} });
  assert(texto(i).includes('no seu privado'), 'lab:dm não confirmou');
  i = await clicar('lab por não-dev', { tipo: 'botao', id: 'lab:tudo', uid: 'u2', msg: {} });
  assert(texto(i).includes('Acesso restrito'), 'lab aberto para não-dev');
  console.log('✔ laboratório');
  // Divulgação: prévia, envio no canal atual, envio em outro canal e bloqueio para não-dev
  i = await clicar('/divulgar', { tipo: 'comando', comando: 'divulgar' });
  assert(texto(i).includes('Adicionar grátis ao meu servidor') && texto(i).includes('oauth2/authorize'), '/divulgar sem botão de convite');
  assert(i.resp.some(([, p]) => p.files?.some(f => f.name === 'kodafive-divulga.jpg')), '/divulgar sem a arte anexada');
  let antesDiv = enviados.length;
  i = await clicar('divulgar:aqui', { tipo: 'botao', id: 'divulgar:aqui', msg: {} });
  const postDiv = enviados.slice(antesDiv).find(e => e.id === 'c-atual');
  assert(postDiv && postDiv.p.files?.length === 1 && JSON.stringify(postDiv.p.components).includes('client_id=') && JSON.stringify(postDiv.p.components).includes('"style":5'), 'divulgar:aqui não postou o card com link');
  assert(JSON.stringify(postDiv.p.allowed_mentions) === '{"parse":[]}', 'divulgação pode mencionar');
  assert(texto(i).includes('Enviado em'), 'divulgar:aqui não confirmou');
  antesDiv = enviados.length;
  await clicar('divulgar:canal', { tipo: 'menu', id: 'divulgar:canal', valores: ['c-pub'], msg: {} });
  assert(enviados.slice(antesDiv).some(e => e.id === 'c-pub'), 'divulgar:canal não postou no canal escolhido');
  i = await clicar('divulgar por não-dev', { tipo: 'botao', id: 'divulgar:aqui', uid: 'u2', msg: {} });
  assert(texto(i).includes('Acesso restrito'), 'divulgação aberta para não-dev');
  antesDiv = enviados.length;
  i = await clicar('divulgar:aqui:volta', { tipo: 'botao', id: 'divulgar:aqui:volta', msg: {} });
  const postVolta = enviados.slice(antesDiv).find(e => e.id === 'c-atual');
  const jsonVolta = JSON.stringify(postVolta?.p.components || []);
  assert(postVolta && jsonVolta.includes('A KODA STUDIOS VOLTOU') && jsonVolta.includes('client_id=') && jsonVolta.includes('"style":5'), 'anúncio da volta sem texto/botão com link');
  assert(postVolta.p.allowed_mentions?.parse?.includes('everyone'), 'anúncio da volta sem ping @everyone');
  i = await clicar('divulgar:inicio:volta', { tipo: 'botao', id: 'divulgar:inicio:volta', msg: {} });
  assert(texto(i).includes('A KODA STUDIOS VOLTOU'), 'prévia do anúncio da volta não abriu');
  assert(i.resp.every(([, p]) => !p.allowed_mentions?.parse?.includes('everyone')), 'prévia do anúncio marca everyone');
  assert(jsonVolta.includes('permissions=') && !jsonVolta.includes('permissions=8&'), 'convite ainda pede Administrador');
  i = await clicar('/ajuda por membro comum', { tipo: 'comando', comando: 'ajuda', uid: 'u2' });
  assert(texto(i).includes('/kodafive') && !texto(i).includes('Acesso restrito'), '/ajuda fechada ou sem comandos');
  // novidades: publica a versão atual no canal escolhido, com imagem e sem marcar ninguém
  i = await clicar('divulgar: prévia das novidades', { tipo: 'botao', id: 'divulgar:inicio:novidades', msg: {} });
  assert(texto(i).includes('divulgar:canal:novidades'), 'prévia das novidades sem escolha de canal');
  await clicar('divulgar: enviar novidades', { tipo: 'menu', id: 'divulgar:canal:novidades', valores: ['c-atualizacoes'], msg: {} });
  const anuncio = enviados.filter(e => e.id === 'c-atualizacoes');
  assert(anuncio.length === 1 && anuncio[0].p.files?.[0]?.name === 'novidades.jpg' && JSON.stringify(anuncio[0].p).includes(`v${require('../package.json').version}`), 'novidades não publicadas');
  assert(!anuncio[0].p.allowed_mentions?.parse?.length && !JSON.stringify(anuncio[0].p.components).includes('@everyone'), 'novidades não podem marcar ninguém');
  console.log('✔ divulgação');

  // Novidades (changelog público em imagem)
  const changelog = require('../src/data/novidades');
  const pkgVersao = require('../package.json').version;
  assert.equal(changelog[0].versao, pkgVersao, `changelog sem a versão ${pkgVersao} no topo de src/data/novidades.js`);
  const T = require('../src/ui/theme');
  for (const v of changelog) {
    assert(/^\d{4}-\d{2}-\d{2}$/.test(v.data) && v.titulo && v.itens.length, `changelog v${v.versao} incompleto`);
    for (const it of v.itens) {
      assert(['novo', 'melhoria', 'correcao'].includes(it.tipo), `v${v.versao}: tipo inválido ${it.tipo}`);
      assert(!it.modulo || T.MODULOS[it.modulo], `v${v.versao}: módulo desconhecido ${it.modulo}`);
      assert(it.texto.length <= 140, `v${v.versao}: texto longo demais para a imagem: ${it.texto}`);
    }
  }
  assert.equal(new Set(changelog.map(v => v.versao)).size, changelog.length, 'versão repetida no changelog');
  i = await clicar('/novidades por membro comum', { tipo: 'comando', comando: 'novidades', uid: 'u2' });
  const pNov = i.resp.find(([, p]) => p?.files?.[0]?.name === 'novidades.jpg')?.[1];
  assert(pNov && Buffer.isBuffer(pNov.files[0].attachment) && JSON.stringify(pNov.components).includes('attachment://novidades.jpg'), `/novidades sem imagem: ${texto(i).slice(0, 300)}`);
  assert(!texto(i).includes('Acesso restrito') && texto(i).includes('Versão atual'), '/novidades fechada ou sem marcação de versão atual');
  i = await clicar('novidades: mais antiga', { tipo: 'botao', id: 'novidades:ver:1:qg', uid: 'u2', msg: {} });
  assert(texto(i).includes(`v${changelog[1].versao}`) && texto(i).includes('qg:home'), 'navegação do changelog falhou');
  i = await clicar('novidades: menu de versões', { tipo: 'menu', id: 'novidades:versao:ajuda', valores: [String(changelog.length - 1)], uid: 'u2', msg: {} });
  assert(texto(i).includes(`v${changelog[changelog.length - 1].versao}`) && texto(i).includes('novidades:ajuda'), 'menu do changelog falhou');
  i = await clicar('novidades: voltar para ajuda', { tipo: 'botao', id: 'novidades:ajuda', uid: 'u2', msg: {} });
  assert(texto(i).includes('/novidades'), 'voltar do changelog para a ajuda falhou');
  i = await clicar('Central com botão de novidades', { tipo: 'comando', comando: 'kodafive' });
  assert(texto(i).includes('novidades:ver:0:qg'), 'Central sem botão de Novidades');
  console.log('✔ novidades');
  // Discord recusando a resposta (50027): tenta de novo, não repete a ação e resume no log
  const recusas = require('../src/core/recusas');
  recusas.ESPERAS.splice(0, 3, 1, 1, 1);
  const recusada = async (opts) => { passos++; const x = interacao(opts); await router.tratar(x); return x; };
  const errosAntes = router.stats.erros;
  const metaR = await db.one("INSERT INTO meta_farm_config (guild_id, item_nome, meta_quantidade) VALUES ('g1', 'Item Recusa', 50) RETURNING id");
  const envio = { tipo: 'modal', id: 'farm:enviar', uid: 'u3', campos: { meta: [String(metaR.id)], qtd: '7', print } };
  const entregas = async () => (await db.one('SELECT COUNT(*)::int AS n FROM entregas_farm WHERE meta_id = $1', [metaR.id])).n;
  i = await recusada({ ...envio, recusar: 2 });
  assert(i.tentativas === 3 && texto(i).includes('Entrega registrada') && await entregas() === 1, 'nova tentativa não resolveu a recusa');
  i = await recusada({ ...envio, recusar: 99 });
  assert(i.tentativas === 4 && !i.resp.length && await entregas() === 2, `recusa total: ${i.tentativas} tentativas`);
  i = await recusada(envio);
  assert(texto(i).includes('Já estava feito') && await entregas() === 2, 'entrega repetida depois da recusa');
  await recusada(envio);
  assert(await entregas() === 3, 'terceiro envio (de propósito) deveria registrar');
  await Promise.all([recusada({ ...envio, campos: { ...envio.campos, qtd: '8' } }), recusada({ ...envio, campos: { ...envio.campos, qtd: '8' } })]);
  assert(await entregas() === 4, 'dois envios iguais ao mesmo tempo registraram em dobro');
  const naPub = () => enviados.filter(e => e.id === 'c-recusa').length;
  const publicarRh = { tipo: 'menu', id: 'rh:publicar_ok', valores: ['c-recusa'], msg: {} };
  await recusada({ ...publicarRh, recusar: 99 });
  i = await recusada(publicarRh);
  assert(naPub() === 1 && texto(i).includes('Painel publicado'), `painel duplicado depois da recusa: ${naPub()}`);
  i = interacao({ ...envio, campos: { ...envio.campos, qtd: '9' }, recusar: 99 }); i.createdTimestamp = Date.now() - 16 * 60_000;
  await router.tratar(i);
  assert.equal(i.tentativas, 1, 'token vencido (16 min) não deveria insistir');
  const f9 = await db.one("INSERT INTO recrutamento (guild_id, user_id, passaporte, experiencia, nome_rp, status, respostas) VALUES ('g1','u2','77','x','Recusado','pendente','{}') RETURNING id");
  let editada = null;
  i = interacao({ tipo: 'botao', id: `rh:aprovar:${f9.id}`, msg: { edit: async (p) => (editada = p) }, recusar: 99 }); i.deferred = true;
  await router.tratar(i);
  assert(JSON.stringify(editada).includes('Aprovado por'), 'ficha não foi editada direto na mensagem');
  assert.equal(router.stats.erros, errosAntes, 'recusa do Discord virou erro do bot');
  const res = recusas.resumo([{ rota: 'rh:aprovar:1', gid: 'g1', ms: 2100, resultado: 'perdidas' }, { rota: 'rh:aprovar:2', gid: 'g2', ms: 3400, resultado: 'resolvidas' }]);
  assert(res.title.startsWith('2 respostas') && res.description.includes('`rh:aprovar` ×2') && res.description.includes('2,1 s a 3,4 s'), res.description);
  assert(recusas.enviarResumo() >= 5 && recusas.enviarResumo() === 0, 'resumo não juntou as recusas');
  await clicar('dev:sistema com recusas', { tipo: 'botao', id: 'dev:sistema', msg: {} });
  console.log('✔ respostas recusadas pelo Discord');
  await clicar('/kodafive final', { tipo: 'comando', comando: 'kodafive' });
  await clicar('painel desatualizado', { tipo: 'botao', id: 'btn_que_nao_existe', msg: {} });

  // Tarefas agendadas rodam sem erro
  const { partes } = require('../src/core/time');
  for (const m of router.modulos) for (const t of m.agendas || []) {
    passos++;
    try { await t.run(client, { ...partes(), hora: 12, minuto: 0, semana: 1 }); } catch (e) { falhas++; erros.push(`agenda ${m.nome}.${t.nome}: ${e.stack}`); }
  }
  assert(!(await db.one("SELECT 1 AS x FROM conduta WHERE tipo = 'suspensao' AND ativa = true")), 'suspensão vencida não expirou');
  console.log('✔ tarefas agendadas');

  await new Promise(r => setTimeout(r, 6500)); // deixa os painéis ao vivo atualizarem
  for (const e of [...new Set(erros)]) console.error('✖', e);
  console.log(`\n${passos} interações • ${enviados.length} mensagens publicadas • ${erros.length ? `${new Set(erros).size} problemas` : 'nenhum problema'}`);
  process.exit(erros.length || falhas ? 1 : 0);
})().catch((e) => { console.error('✖ FALHOU:', e); for (const x of erros) console.error('✖', x); process.exit(1); });
