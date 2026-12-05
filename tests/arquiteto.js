// Teste do Arquiteto: Postgres em memória (PGlite) + Discord simulado que cria, edita e apaga canais e cargos
// de verdade (com as regras do Discord que importam: nome de canal, limites, permissão que o bot não tem).
// Cenários: servidor vazio, servidor bagunçado com 150 canais, canais da Comunidade, bot sem permissão,
// cargo acima do bot, reinício no meio da obra, cancelar, desfazer e dois servidores ao mesmo tempo.
process.env.DEV_IDS = 'dev';
process.env.LOG_LEVEL = 'error';
process.env.ASSET_BASE_URL = 'https://cdn.exemplo/assets';

const assert = require('assert');
const { PermissionFlagsBits: PF, OverwriteType } = require('discord.js');
const db = require('../src/core/db');
const { validarPayload, validarModal } = require('./validar');

const erros = [];
let passos = 0;

// ---------------------------------------------------------------- Discord simulado
class Col extends Map {
  some(f) { for (const v of this.values()) if (f(v)) return true; return false; }
  find(f) { for (const v of this.values()) if (f(v)) return v; return undefined; }
  filter(f) { return new Col([...this].filter(([, v]) => f(v))); }
  first() { return this.values().next().value; }
}
const erroDc = (code, msg = 'erro') => Object.assign(new Error(msg), { code, status: 400 });
let seq = 900000;
const nid = () => String(++seq);
const TIPO = { TEXTO: 0, VOZ: 2, CAT: 4, ANUNCIO: 5 };
const servidores = new Map();
const todosCanais = () => [...servidores.values()].flatMap(g => [...g.channels.cache.values()]);

const PERM_PADRAO = require('../src/core/permbot').CONVITE | PF.ManageChannels;

// O que o Discord faz com o nome de um canal de texto (mesma regra do Arquiteto: aqui serve para pegar diferença)
const nomeDiscord = (nome, tipo) => (tipo === TIPO.TEXTO || tipo === TIPO.ANUNCIO ? String(nome).replace(/[A-Z]/g, c => c.toLowerCase()).replace(/ +/g, '-') : String(nome));

function mkServidor(gid, { perms = PERM_PADRAO, topoBot = 50, comunidade = false } = {}) {
  const g = { id: gid, name: `Facção ${gid}`, ownerId: 'u1', features: comunidade ? ['COMMUNITY'] : [], memberCount: 2, iconURL: () => null };
  g.client = client;
  servidores.set(gid, g);
  client.guilds.cache.set(gid, g);
  const botPerm = { bits: perms, has: (b) => (botPerm.bits & BigInt(b)) === BigInt(b) };

  // cargos
  const roles = new Col();
  const mkRole = (d) => {
    const r = {
      color: 0, hoist: false, managed: false, ...d,
      get editable() { return !r.managed && r.position < botRole.position; },
      edit: async (o) => {
        if (!botPerm.has(PF.ManageRoles) || !r.editable) throw erroDc(50013, 'Missing Permissions');
        if (o.name != null) { if (String(o.name).length > 100) throw erroDc(50035); r.name = o.name; }
        if ('color' in o) throw new Error('use colors, não color (obsoleto no discord.js)');
        if (o.colors?.primaryColor != null) r.color = o.colors.primaryColor;
        if ('hoist' in o) r.hoist = !!o.hoist;
        return r;
      },
      delete: async () => { if (!r.editable) throw erroDc(50013); roles.delete(r.id); },
    };
    roles.set(r.id, r);
    return r;
  };
  mkRole({ id: gid, name: '@everyone', position: 0 });
  const botRole = mkRole({ id: `${gid}-bot`, name: 'KodaFive', position: topoBot, managed: true });
  g.roles = {
    cache: roles,
    create: async (o) => {
      if (!botPerm.has(PF.ManageRoles)) throw erroDc(50013);
      if (roles.size >= 250) throw erroDc(30005);
      if (BigInt(o.permissions || 0n) & ~botPerm.bits) throw erroDc(50013);
      for (const r of roles.values()) if (r.position >= 1 && r.id !== gid) r.position++;
      return mkRole({ id: nid(), name: o.name, color: ('color' in o) ? (() => { throw new Error('use colors, não color (obsoleto no discord.js)'); })() : (o.colors?.primaryColor || 0), hoist: !!o.hoist, position: 1 });
    },
    setPositions: async (lista) => {
      // Discord: pôr um cargo numa posição ocupada por outro que o bot não controla empurra esse outro → 50013
      const vagas = new Set([...roles.values()].filter(r => r.editable && r.id !== gid).map(r => r.position));
      for (const { position } of lista) if (!vagas.has(position)) throw erroDc(50013, 'empurraria cargo fora do alcance do bot');
      for (const { role, position } of lista) {
        const r = roles.get(role);
        if (!r?.editable || position >= botRole.position) throw erroDc(50013, 'posição acima do bot');
        r.position = position;
      }
    },
  };

  // canais
  const canais = new Col();
  const conferirOw = (lista = []) => lista.map(o => {
    const allow = BigInt(o.allow || 0n), deny = BigInt(o.deny || 0n);
    // o Discord recusa dar ou tirar permissão que o próprio bot não tem
    if ((allow | deny) & ~botPerm.bits) throw erroDc(50013, 'overwrite com permissão que o bot não tem');
    if (!roles.has(o.id) && o.id !== 'bot' && !membros.has(o.id)) throw erroDc(50035, `overwrite para id desconhecido ${o.id}`);
    return { id: o.id, type: o.type, allow: { bitfield: allow }, deny: { bitfield: deny } };
  });
  const mkCanal = (d) => {
    const ch = {
      id: nid(), topic: null, parentId: null, rawPosition: canais.size, permissionsLocked: false, msgs: new Map(), ...d,
      get guild() { return g; }, get position() { return ch.rawPosition; },
      isThread: () => false, isTextBased: () => ch.type !== TIPO.CAT,
      permissionsFor: () => ({ has: (b) => botPerm.has(b) }),
      edit: async (o) => {
        if (!botPerm.has(PF.ManageChannels)) throw erroDc(50013);
        if (!canais.has(ch.id)) throw erroDc(10003, 'Unknown Channel');
        if (o.name != null) {
          if (!String(o.name).trim() || String(o.name).length > 100) throw erroDc(50035, 'nome inválido');
          ch.name = nomeDiscord(o.name, ch.type);
        }
        if ('parent' in o) {
          if (o.parent && !canais.get(o.parent)) throw erroDc(50035, 'categoria não existe');
          if (o.parent && [...canais.values()].filter(c => c.parentId === o.parent && c.id !== ch.id).length >= 50) throw erroDc(50035, 'categoria cheia');
          ch.parentId = o.parent || null;
        }
        if (o.permissionOverwrites) ch.permissionOverwrites.cache = new Col(conferirOw(o.permissionOverwrites).map(x => [x.id, x]));
        if (o.lockPermissions && ch.parentId) {
          ch.permissionOverwrites.cache = new Col([...canais.get(ch.parentId).permissionOverwrites.cache]);
          ch.permissionsLocked = true;
        } else if (o.permissionOverwrites || o.lockPermissions === false) ch.permissionsLocked = false;
        if ('topic' in o) ch.topic = o.topic;
        return ch;
      },
      delete: async () => {
        if (!botPerm.has(PF.ManageChannels)) throw erroDc(50013);
        if (!canais.has(ch.id)) throw erroDc(10003);
        if (ch.id === g.rulesChannelId || ch.id === g.publicUpdatesChannelId) throw erroDc(50074, 'canal da comunidade');
        canais.delete(ch.id);
        for (const c of canais.values()) if (c.parentId === ch.id) c.parentId = null; // o Discord solta os canais de dentro
      },
      send: async (p) => {
        erros.push(...validarPayload(p, `envio #${ch.name}`));
        const m = { id: nid(), channelId: ch.id, payload: p, delete: async () => { ch.msgs.delete(m.id); }, edit: async () => m };
        ch.msgs.set(m.id, m);
        return m;
      },
      messages: { fetch: async (id) => ch.msgs.get(id) || null },
    };
    ch.permissionOverwrites = { cache: new Col() };
    canais.set(ch.id, ch);
    return ch;
  };
  g.channels = {
    cache: canais,
    create: async (o) => {
      if (!botPerm.has(PF.ManageChannels)) throw erroDc(50013);
      if (canais.size >= 500) throw erroDc(30013, 'limite de canais');
      if (!String(o.name).trim() || String(o.name).length > 100) throw erroDc(50035, 'nome inválido');
      if (o.parent && !canais.get(o.parent)) throw erroDc(50035, 'categoria não existe');
      if (o.parent && [...canais.values()].filter(c => c.parentId === o.parent).length >= 50) throw erroDc(50035, 'categoria cheia');
      if (o.type === TIPO.ANUNCIO && !g.features.includes('COMMUNITY')) throw erroDc(50035, 'anúncio sem comunidade');
      const ch = mkCanal({ name: nomeDiscord(o.name, o.type ?? 0), type: o.type ?? 0, parentId: o.parent || null, topic: o.topic || null });
      ch.permissionOverwrites.cache = new Col(conferirOw(o.permissionOverwrites).map(x => [x.id, x]));
      return ch;
    },
    fetch: async (id) => { if (canais.has(id)) return canais.get(id); throw erroDc(10003, 'Unknown Channel'); },
    setPositions: async (lista) => { for (const { channel, position } of lista) { const c = canais.get(channel); if (c) c.rawPosition = position; } },
  };
  g._mkCanal = mkCanal;
  g._mkRole = mkRole;
  g._botPerm = botPerm;

  // membros
  const meusMembros = new Col();
  const mk = (id, nome, admin) => {
    const rc = new Col();
    const m = {
      id, user: mkUser(id, nome), displayName: nome, nickname: null, guild: g, client,
      permissions: { has: () => admin },
      roles: {
        cache: rc,
        get highest() { return [...rc.values()].sort((a, b) => b.position - a.position)[0] || roles.get(gid); },
        add: async (lista) => { for (const r of [].concat(lista)) { const role = typeof r === 'string' ? roles.get(r) : r; if (!role?.editable) throw erroDc(50013); rc.set(role.id, role); } },
        remove: async (lista) => { for (const r of [].concat(lista)) rc.delete(typeof r === 'string' ? r : r.id); },
      },
    };
    meusMembros.set(id, m);
    return m;
  };
  mk('u1', 'Chefe', true); mk('u2', 'Soldado', false);
  g.members = {
    cache: meusMembros,
    fetch: async (x) => (typeof x === 'string' ? meusMembros.get(x) : meusMembros),
    me: { id: 'bot', nickname: null, displayName: 'KodaFive', avatarURL: () => null, bannerURL: () => null,
      permissions: botPerm, roles: { highest: botRole } },
    editMe: async () => {},
  };
  return g;
}

const membros = new Map();
const mkUser = (id, nome) => {
  if (!membros.has(id)) membros.set(id, { id, bot: false, username: nome, globalName: nome, tag: nome, displayAvatarURL: () => `https://cdn/${id}.png`, dms: [], send: async function (p) { this.dms.push(p); return {}; } });
  return membros.get(id);
};
const client = {
  user: { id: 'bot', tag: 'KodaFive#0001' },
  application: { id: 'app123' },
  guilds: { cache: new Col() },
  channels: {
    get cache() { return new Col(todosCanais().map(c => [c.id, c])); },
    fetch: async (id) => todosCanais().find(c => c.id === id) || null,
  },
  users: { fetch: async (id) => membros.get(id) || null },
  ws: { ping: 30 },
};

// ---------------------------------------------------------------- interações
function interacao(g, { tipo, id, valores = [], campos = {}, comando, uid = 'u1', msg }) {
  const m = g.members.cache.get(uid);
  const resp = [];
  const i = {
    client, guild: g, guildId: g.id, channelId: 'x', user: m.user, member: m, customId: id, commandName: comando, values: valores,
    replied: false, deferred: false, resp,
    isRepliable: () => true, isAutocomplete: () => false,
    isChatInputCommand: () => tipo === 'comando', isContextMenuCommand: () => false,
    isMessageComponent: () => tipo === 'botao' || tipo === 'menu', isModalSubmit: () => tipo === 'modal', isFromMessage: () => !!msg,
    reply: async (p) => { i.replied = true; resp.push(['reply', p]); },
    update: async (p) => { i.replied = true; resp.push(['update', p]); },
    editReply: async (p) => { resp.push(['editReply', p]); },
    followUp: async (p) => { resp.push(['followUp', p]); },
    deferReply: async () => { i.deferred = true; },
    deferUpdate: async () => { i.deferred = true; },
    showModal: async (md) => { i.replied = true; resp.push(['modal', md]); },
    message: msg || { id: 'm1', components: [] },
    fields: {
      getTextInputValue: (k) => { if (!(k in campos)) throw new Error('sem campo ' + k); return campos[k]; },
      getStringSelectValues: (k) => campos[k],
      getRadioGroup: (k) => campos[k] ?? null,
      getCheckboxGroup: (k) => campos[k] ?? [],
    },
  };
  return i;
}

const router = require('../src/core/router');
async function clicar(g, rotulo, opts) {
  passos++;
  const i = interacao(g, opts);
  await router.tratar(i);
  if (!i.resp.length) erros.push(`${rotulo}: nenhuma resposta`);
  for (const [tipo, p] of i.resp) {
    if (tipo === 'modal') erros.push(...validarModal(p, rotulo));
    else erros.push(...validarPayload(p, rotulo));
    if (JSON.stringify(p).includes('Código do erro')) erros.push(`${rotulo}: erro interno no handler`);
  }
  return i;
}
const texto = (i) => JSON.stringify(i.resp);
const ultimo = (i) => i.resp[i.resp.length - 1]?.[1];
// todos os menus da última resposta
function menus(i) {
  const out = [];
  const visitar = (c) => { if (c.type === 3) out.push(c); (c.components || []).forEach(visitar); if (c.accessory) visitar(c.accessory); };
  (ultimo(i)?.components || []).forEach(visitar);
  return out;
}
const botao = (b) => ({ tipo: 'botao', id: b, msg: {} });
const menu = (id, v) => ({ tipo: 'menu', id, valores: [v], msg: {} });
const modal = (id, campos) => ({ tipo: 'modal', id, campos, msg: {} });

const repo = require('../src/repo/arquiteto');
const pedreiro = require('../src/arquiteto/pedreiro');
async function esperar(id, estados, ms = 60000) {
  const ate = Date.now() + ms;
  for (;;) {
    const o = await repo.obra(id);
    if (estados.includes(o.status)) return o;
    if (Date.now() > ate) throw new Error(`obra ${id} parou em ${o.status} (passo ${o.passo}/${o.acoes.length})`);
    await new Promise(r => setTimeout(r, 40));
  }
}
const obraAtual = async (g) => repo.ultima(g.id);
const nomes = (g, tipo) => [...g.channels.cache.values()].filter(c => tipo == null || c.type === tipo).map(c => c.name);
const ver = (ch, id) => {
  const o = ch.permissionOverwrites.cache.get(id);
  if (!o) return null;
  return (o.allow.bitfield & PF.ViewChannel) ? 'sim' : (o.deny.bitfield & PF.ViewChannel) ? 'nao' : null;
};
const ok = (msg) => console.log(`✔ ${msg}`);
const norm = (s) => require('../src/arquiteto/casador').normalizar(s).replace(/\s+/g, ''); // "🔊┃𝗿𝗮́𝗱𝗶𝗼 1" -> "radio1"

// ---------------------------------------------------------------- execução
(async () => {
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
  router.carregar();
  pedreiro.FILA.pausa = 0;
  const cfgRepo = require('../src/repo/config');
  const A = require('../src/modules/arquiteto')._interno;
  let i;

  // ======================= 1) servidor vazio, todas as telas, construir, conferir, desfazer
  const g1 = mkServidor('g1');
  await cfgRepo.salvar('g1', { is_vip: true });
  i = await clicar(g1, '/arquiteto', { tipo: 'comando', comando: 'arquiteto' });
  assert(texto(i).includes('Modelo pronto'), 'início sem os caminhos');
  i = await clicar(g1, 'modelo crime', menu('arquiteto:modelo', 'crime'));
  assert(texto(i).includes('attachment://arquiteto.jpg') || texto(i).includes('🟢'), 'estúdio sem prévia');
  const temImagem = !!ultimo(i).files?.length;
  i = await clicar(g1, 'tipo policia', menu('arquiteto:tipo', 'policia'));
  assert(texto(i).includes('Polícia'), 'tipo não trocou');
  i = await clicar(g1, 'tipo crime', menu('arquiteto:tipo', 'crime'));
  for (const p of ['neon', 'minimal', 'elegante', 'pista', 'militar', 'classico']) i = await clicar(g1, `preset ${p}`, menu('arquiteto:preset', p));
  for (const m of ['somar', 'zero', 'reorganizar']) i = await clicar(g1, `modo ${m}`, menu('arquiteto:modo', m));
  ok(`estúdio: tipos, 6 estilos e 3 modos (${temImagem ? 'prévia em imagem' : 'prévia em texto'})`);

  // ajuste fino: clica em TODAS as opções de todos os seletores
  i = await clicar(g1, 'fino', botao('arquiteto:fino'));
  let nOpcoes = 0;
  for (const mn of menus(i)) {
    for (const op of mn.options) {
      if (op.value.startsWith('_')) continue;
      const r = await clicar(g1, `${mn.custom_id}=${op.value}`, menu(mn.custom_id, op.value));
      const marcado = menus(r).find(x => x.custom_id === mn.custom_id)?.options.find(o => o.default)?.value;
      if (marcado !== op.value) erros.push(`${mn.custom_id}: escolhi ${op.value} e ficou ${marcado}`);
      nOpcoes++;
    }
  }
  assert(nOpcoes > 50, `poucas opções no ajuste fino (${nOpcoes})`);
  i = await clicar(g1, 'cor abre', botao('arquiteto:cor'));
  i = await clicar(g1, 'cor inválida', modal('arquiteto:cor_ok', { cor: 'zz' }));
  assert(texto(i).includes('#RRGGBB'), 'cor inválida aceita');
  i = await clicar(g1, 'cor ok', modal('arquiteto:cor_ok', { cor: '#ff0055' }));
  assert(texto(i).includes('#FF0055'), 'cor única não aplicada');
  i = await clicar(g1, 'preset neon de novo', menu('arquiteto:preset', 'neon'));
  ok(`ajuste fino: ${nOpcoes} opções clicadas, cada uma ficou marcada`);

  // facção, módulos, canais
  i = await clicar(g1, 'facção abre', botao('arquiteto:faccao'));
  i = await clicar(g1, 'facção ok', modal('arquiteto:faccao_ok', { nome: 'Tropa do Norte', hier: 'Patrão\nGerente\nVapor\nSoldado', membro: 'Tropa', lider: 'Cúpula', tamanho: 'g' }));
  assert(texto(i).includes('TROPA DO NORTE') || texto(i).includes('Tropa do Norte'), 'nome da facção não aplicado');
  i = await clicar(g1, 'módulos abre', botao('arquiteto:modulos'));
  i = await clicar(g1, 'módulos ok', modal('arquiteto:modulos_ok', { mods: ['rh', 'ponto', 'farm', 'tribunal', 'plantao', 'organo', 'aliancas', 'sugestoes', 'boletim'] }));
  i = await clicar(g1, 'canais', botao('arquiteto:canais'));
  for (const op of menus(i).find(m => m.custom_id === 'arquiteto:canal_cat').options) i = await clicar(g1, `categoria ${op.value}`, menu('arquiteto:canal_cat', op.value));
  i = await clicar(g1, 'categoria facção', menu('arquiteto:canal_cat', 'faccao'));
  i = await clicar(g1, 'canal geral abre', menu('arquiteto:canal:faccao', 'geral'));
  assert(ultimo(i).custom_id?.startsWith('arquiteto:canal_ok:faccao:geral'), 'modal do canal não abriu');
  i = await clicar(g1, 'renomeia geral', modal('arquiteto:canal_ok:faccao:geral', { nome: 'resenha', tirar: [] }));
  assert(texto(i).includes('resenha'), 'renomear canal falhou');
  i = await clicar(g1, 'tira mídia', modal('arquiteto:canal_ok:faccao:midia', { nome: 'mídia', tirar: ['sim'] }));
  assert(texto(i).includes('Devolver: mídia'), 'canal tirado não aparece para devolver');
  i = await clicar(g1, 'devolve mídia', menu('arquiteto:canal:faccao', 'volta:midia'));
  assert(!texto(i).includes('Devolver: mídia'), 'devolver não funcionou');
  i = await clicar(g1, 'tira treino', modal('arquiteto:canal_ok:faccao:treino', { nome: 'treinamento', tirar: ['sim'] }));
  i = await clicar(g1, 'add abre', botao('arquiteto:add:texto'));
  i = await clicar(g1, 'add texto', modal('arquiteto:add_ok:texto', { nome: 'loja da tropa', cat: 'faccao' }));
  i = await clicar(g1, 'add voz', modal('arquiteto:add_ok:voz', { nome: 'sala de ação', cat: 'faccao' }));
  assert(texto(i).includes('loja') && texto(i).includes('sala'), 'canais extras não entraram');
  i = await clicar(g1, 'vozes abre', botao('arquiteto:vozes'));
  i = await clicar(g1, 'vozes 3', modal('arquiteto:vozes_ok', { n: '3' }));
  i = await clicar(g1, 'catnome abre', botao('arquiteto:catnome:inicio'));
  i = await clicar(g1, 'catnome ok', modal('arquiteto:catnome_ok:inicio', { nome: 'portaria' }));
  assert(texto(i).includes('PORTARIA') || texto(i).includes('𝗣𝗢𝗥𝗧𝗔𝗥𝗜𝗔'), 'categoria não renomeada');
  i = await clicar(g1, 'quem vê', botao('arquiteto:quem'));
  assert(texto(i).includes('Quem vê o quê'), 'quem vê falhou');
  ok('facção, módulos (Premium), canais: renomear, tirar, devolver, extras, rádios, categoria');

  // construir
  i = await clicar(g1, 'estúdio', botao('arquiteto:estudio'));
  i = await clicar(g1, 'construir', botao('arquiteto:construir'));
  assert(texto(i).includes('O que vai acontecer') && texto(i).includes('arquiteto:confirmar'), 'tela de confirmação errada');
  const { planta: p1 } = await A.analisar({ gid: 'g1', guild: g1, premium: async () => true, cfg: () => cfgRepo.obter('g1') }, require('../src/arquiteto/planta').normalizarRascunho(await repo.rascunho('g1')));
  i = await clicar(g1, 'confirmar', botao('arquiteto:confirmar'));
  let o1 = await esperar((await obraAtual(g1)).id, ['concluida', 'falhou']);
  assert.equal(o1.status, 'concluida');
  const esperados = p1.categorias.length + p1.categorias.reduce((s, c) => s + c.canais.length, 0);
  assert.equal(g1.channels.cache.size, esperados, `canais criados ${g1.channels.cache.size} ≠ planta ${esperados}`);
  for (const c of p1.categorias) for (const ch of c.canais) {
    const real = g1.channels.cache.get(o1.ids[ch.chave]);
    assert(real, `canal ${ch.chave} não existe`);
    assert.equal(real.name, ch.nome, `nome de ${ch.chave} difere da prévia`);
    assert.equal(real.parentId, o1.ids[`cat:${c.chave}`], `${ch.chave} fora da categoria`);
  }
  const simples = (g, t) => nomes(g, t).map(norm);
  assert(simples(g1).some(n => n.includes('resenha')) && simples(g1).some(n => n.includes('lojadatropa')), 'renomeio/extra não construídos');
  assert(!simples(g1).some(n => n.includes('treinamento')), 'canal tirado foi criado');
  assert.equal(simples(g1, TIPO.VOZ).filter(n => /^radio\d$/.test(n)).length, 3, 'número de rádios errado');
  // permissões
  const membro = o1.ids['cargo:membro'], lider = o1.ids['cargo:lideranca'];
  const geral = g1.channels.cache.get(o1.ids.geral), analise = g1.channels.cache.get(o1.ids.analise), regras = g1.channels.cache.get(o1.ids.regras);
  assert.equal(ver(geral, 'g1'), 'nao', 'canal da facção aberto para todos');
  assert.equal(ver(geral, membro), 'sim', 'membro não vê o canal da facção');
  assert.equal(ver(analise, membro), null, 'membro vê a análise de fichas');
  assert.equal(ver(analise, lider), 'sim', 'liderança não vê a análise');
  assert.equal(ver(analise, o1.ids['cargo:recrutador']), 'sim', 'recrutador não vê a análise');
  assert(regras.permissionOverwrites.cache.get('g1').deny.bitfield & PF.SendMessages, 'regras aceita mensagem de todos');
  assert.equal(ver(regras, 'bot'), 'sim', 'bot sem acesso garantido');
  // cargos e configuração
  const cargosG1 = [...g1.roles.cache.values()];
  const patrao = cargosG1.find(r => norm(r.name) === 'patrao'), soldado = cargosG1.find(r => norm(r.name) === 'soldado');
  assert(patrao && soldado, `hierarquia não criada: ${cargosG1.map(r => r.name).join(', ')}`);
  assert(patrao.position > soldado.position, 'ordem dos cargos errada');
  assert(patrao.color && patrao.color !== soldado.color && patrao.hoist, 'hierarquia sem degradê ou sem separar');
  const posLider = cargosG1.find(r => r.id === o1.ids['cargo:lideranca']).position;
  assert(soldado.position > posLider || patrao.position < 50, 'cargos fora de ordem em relação ao bot');
  cfgRepo.invalidar('g1');
  const cfg1 = await cfgRepo.obter('g1');
  assert.equal(cfg1.canal_rh_id, o1.ids.analise, 'canal de fichas não ligado');
  assert.equal(cfg1.cargo_aprovado_id, membro, 'cargo de aprovado não ligado');
  assert.equal(cfg1.cargo_tribunal_id, lider, 'cargo do tribunal não ligado');
  assert.equal(cfg1.canal_log_tribunal_id, o1.ids.tribunal, 'canal do tribunal não ligado');
  assert.equal(cfg1.ponto_msg_canal_id, o1.ids.ponto, 'ponto não ligado');
  assert(cfg1.ponto_msg_id, 'painel do ponto sem mensagem salva');
  assert.equal(cfg1.nome_faccao, 'Tropa do Norte', 'nome da facção não salvo');
  const sug = await db.one('SELECT canal_analise_id FROM config_sugestao WHERE guild_id = $1', ['g1']);
  assert.equal(sug?.canal_analise_id, o1.ids['sug-analise'], 'análise de sugestões não ligada');
  for (const k of ['ficha', 'ponto', 'farm', 'plantao', 'organo', 'diplomacia', 'sugestoes', 'comece']) {
    assert(g1.channels.cache.get(o1.ids[k]).msgs.size >= 1, `nada publicado em ${k}`);
  }
  assert.equal(o1.avisos.length, 0, `avisos inesperados: ${o1.avisos.join(' | ')}`);
  ok(`obra completa: ${g1.channels.cache.size} canais, ${o1.criados.filter(c => c.tipo === 'cargo').length} cargos, permissões, 8 painéis e configuração ligados`);

  // rodar de novo não muda nada (a prévia não mente e a obra é estável)
  const de = await A.analisar({ gid: 'g1', guild: g1, premium: async () => true, cfg: () => cfgRepo.obter('g1') }, require('../src/arquiteto/planta').normalizarRascunho(await repo.rascunho('g1')));
  const criaria = de.dif.acoes.filter(a => /criar/.test(a.t));
  assert.equal(criaria.length, 0, `rodar de novo criaria: ${criaria.map(a => a.chave).join(', ')}`);
  assert([...de.dif.estado.values()].every(v => v === 'mantem'), 'rodar de novo ainda muda coisas');
  ok('rodar de novo: nada a criar, tudo "mantém" (prévia = resultado)');

  // tela da obra, cargo de líder, desfazer
  i = await clicar(g1, 'obra', botao(`arquiteto:obra:${o1.id}`));
  assert(texto(i).includes('Pronta') && texto(i).includes(`arquiteto:desfazer:${o1.id}`), 'tela da obra pronta errada');
  i = await clicar(g1, 'líder', botao(`arquiteto:lider:${o1.id}`));
  assert(g1.members.cache.get('u1').roles.cache.has(lider), 'cargo de liderança não dado');
  i = await clicar(g1, 'desfazer abre', botao(`arquiteto:desfazer:${o1.id}`));
  i = await clicar(g1, 'desfazer errado', modal(`arquiteto:desfazer_ok:${o1.id}`, { ok: 'sim' }));
  assert(texto(i).includes('Nada foi feito'), 'desfazer sem confirmação');
  i = await clicar(g1, 'desfazer', modal(`arquiteto:desfazer_ok:${o1.id}`, { ok: 'desfazer' }));
  o1 = await esperar(o1.id, ['desfeita']);
  assert.equal(g1.channels.cache.size, 0, `sobraram ${g1.channels.cache.size} canais depois de desfazer`);
  assert.equal(g1.roles.cache.size, 2, 'sobraram cargos depois de desfazer');
  cfgRepo.invalidar('g1');
  const cfg1b = await cfgRepo.obter('g1');
  assert(!cfg1b.canal_rh_id && !cfg1b.cargo_aprovado_id && !cfg1b.cargo_tribunal_id && cfg1b.nome_faccao === 'Nossa Facção'
    && !cfg1b.ponto_msg_id && !cfg1b.msg_vitrine_farm && !cfg1b.canal_plantao_id && !cfg1b.organograma_msg_id,
    `configuração não voltou: ${JSON.stringify({ rh: cfg1b.canal_rh_id, ap: cfg1b.cargo_aprovado_id, nome: cfg1b.nome_faccao })}`);
  ok('desfazer: servidor e configuração voltaram ao estado original');

  // ======================= 2) servidor bagunçado (150 canais), Comunidade, cargo acima do bot, modo zero
  const g2 = mkServidor('g2', { comunidade: true, topoBot: 20 });
  const velhos = [];
  const cats = [];
  for (let k = 0; k < 6; k++) cats.push(g2._mkCanal({ name: `CATEGORIA ${k}`, type: TIPO.CAT }));
  for (let k = 0; k < 150; k++) velhos.push(g2._mkCanal({ name: `canal-${k}`, type: k % 10 === 0 ? TIPO.VOZ : TIPO.TEXTO, parentId: cats[k % 6].id }));
  const rules = g2._mkCanal({ name: 'regras-oficiais', type: TIPO.TEXTO, parentId: cats[0].id });
  g2.rulesChannelId = rules.id;
  g2._mkRole({ id: 'dono-g2', name: 'Patrão', position: 30 });   // acima do bot
  g2._mkRole({ id: 'membro-g2', name: 'Membro', position: 3 });
  const antesG2 = new Map([...g2.channels.cache.values()].map(c => [c.id, { name: c.name, parent: c.parentId }]));
  i = await clicar(g2, 'modelo g2', menu('arquiteto:modelo', 'crime'));
  i = await clicar(g2, 'modo zero', menu('arquiteto:modo', 'zero'));
  i = await clicar(g2, 'construir zero', botao('arquiteto:construir'));
  assert(texto(i).includes('ARQUIVO') && texto(i).includes('arquiteto:zero'), 'confirmação do modo zero sem arquivo');
  i = await clicar(g2, 'zero errado', modal('arquiteto:zero_ok', { ok: 'zer' }));
  assert(!(await obraAtual(g2)), 'obra começou sem confirmar ZERO');
  i = await clicar(g2, 'zero ok', modal('arquiteto:zero_ok', { ok: 'zero' }));
  let o2 = await esperar((await obraAtual(g2)).id, ['concluida', 'falhou']);
  assert.equal(o2.status, 'concluida');
  const arquivos = [...g2.channels.cache.values()].filter(c => c.type === TIPO.CAT && c.name.includes('ARQUIVO'));
  assert.equal(arquivos.length, 3, `150 canais deviam ir para 3 arquivos (deu ${arquivos.length})`);
  for (const a of arquivos) {
    const dentro = [...g2.channels.cache.values()].filter(c => c.parentId === a.id);
    assert(dentro.length <= 50, 'arquivo com mais de 50 canais');
    assert.equal(ver(a, 'g2'), 'nao', 'arquivo visível para todos');
  }
  assert(velhos.every(v => arquivos.some(a => a.id === g2.channels.cache.get(v.id)?.parentId)), 'canal antigo fora do arquivo');
  assert.equal(g2.channels.cache.get(rules.id).parentId, cats[0].id, 'canal de regras da Comunidade foi mexido');
  assert(g2.channels.cache.has(cats[0].id), 'categoria com o canal da Comunidade foi apagada');
  assert(!g2.channels.cache.has(cats[1].id), 'categoria antiga vazia não foi tirada');
  assert.equal([...g2.roles.cache.values()].filter(r => r.name === 'Patrão').length, 1, 'cargo acima do bot foi duplicado');
  assert(o2.avisos.length === 0 || o2.avisos.every(a => !/Passo/.test(a)), `passos falharam: ${o2.avisos.join(' | ')}`);
  assert(g2.channels.cache.get(o2.ids.avisos).type === TIPO.ANUNCIO, 'avisos não virou canal de anúncio na Comunidade');
  ok('modo zero: 150 canais em 3 arquivos escondidos, Comunidade intacta, cargo acima do bot reaproveitado');

  i = await clicar(g2, 'desfazer g2', modal(`arquiteto:desfazer_ok:${o2.id}`, { ok: 'DESFAZER' }));
  o2 = await esperar(o2.id, ['desfeita']);
  const depois = [...g2.channels.cache.values()].filter(c => c.type !== TIPO.CAT);
  assert.equal(depois.length, 151, `canais antigos ${depois.length} ≠ 151`);
  for (const c of depois) {
    const a = antesG2.get(c.id);
    assert.equal(c.name, a.name, `nome de ${a.name} não voltou`);
    const paiNome = g2.channels.cache.get(c.parentId)?.name;
    assert.equal(paiNome, antesG2.get(a.parent)?.name, `${a.name} não voltou para a categoria`);
  }
  assert(![...g2.channels.cache.values()].some(c => c.name.includes('ARQUIVO')), 'arquivo ficou depois de desfazer');
  assert.equal([...g2.channels.cache.values()].filter(c => c.type === TIPO.CAT).length, 6, 'categorias antigas não voltaram');
  ok('desfazer do modo zero: 151 canais de volta no lugar, categorias recriadas, arquivo removido');

  // ======================= 3) reorganizar reaproveita o que existe
  const g3 = mkServidor('g3');
  const c3 = g3._mkCanal({ name: 'CHAT', type: TIPO.CAT });
  const chatGeral = g3._mkCanal({ name: 'chat-geral', type: TIPO.TEXTO, parentId: c3.id });
  const regras3 = g3._mkCanal({ name: '📜regras', type: TIPO.TEXTO });
  const membro3 = g3._mkRole({ id: 'membro-g3', name: 'Membro', position: 3 });
  i = await clicar(g3, 'modelo g3', menu('arquiteto:modelo', 'crime'));
  assert(texto(i).includes('Reconheci'), 'não disse o que reconheceu');
  i = await clicar(g3, 'confirmar g3', botao('arquiteto:confirmar'));
  let o3 = await esperar((await obraAtual(g3)).id, ['concluida', 'falhou']);
  assert.equal(o3.ids.geral, chatGeral.id, 'não reaproveitou o chat geral');
  assert.equal(o3.ids.regras, regras3.id, 'não reaproveitou as regras');
  assert.equal(o3.ids['cargo:membro'], membro3.id, 'não reaproveitou o cargo Membro');
  assert.notEqual(chatGeral.name, 'chat-geral', 'canal reaproveitado não foi renomeado');
  i = await clicar(g3, 'desfazer g3', modal(`arquiteto:desfazer_ok:${o3.id}`, { ok: 'DESFAZER' }));
  o3 = await esperar(o3.id, ['desfeita']);
  assert.equal(chatGeral.name, 'chat-geral', 'nome do canal não voltou');
  assert.equal(chatGeral.parentId, c3.id, 'canal não voltou para a categoria');
  assert.equal(membro3.name, 'Membro', 'nome do cargo não voltou');
  assert(g3.roles.cache.has('membro-g3') && g3.channels.cache.has(regras3.id), 'desfazer apagou coisa que já existia');
  ok('reorganizar: reaproveita canais e cargos, renomeia e desfazer devolve os nomes');

  // ======================= 4) bot sem permissão de gerenciar canais
  const g4 = mkServidor('g4', { perms: require('../src/core/permbot').CONVITE });
  i = await clicar(g4, 'início sem permissão', { tipo: 'comando', comando: 'arquiteto' });
  assert(texto(i).includes('Autorizar permissões') && texto(i).includes('guild_id=g4'), 'início não pediu permissão');
  i = await clicar(g4, 'modelo g4', menu('arquiteto:modelo', 'mafia'));
  i = await clicar(g4, 'construir sem permissão', botao('arquiteto:construir'));
  assert(texto(i).includes('Falta permissão') && !texto(i).includes('arquiteto:confirmar'), 'deixou construir sem permissão');
  assert(!texto(i).includes('permissions=8&'), 'link pede Administrador');
  i = await clicar(g4, 'confirmar forçado', botao('arquiteto:confirmar'));
  assert(!(await obraAtual(g4)), 'obra criada sem permissão');
  ok('sem permissão: pede para autorizar (sem Administrador) e não começa a obra');

  // ======================= 5) cancelar no meio e reinício no meio
  const g5 = mkServidor('g5');
  pedreiro.FILA.pausa = 15;
  i = await clicar(g5, 'modelo g5', menu('arquiteto:modelo', 'gangue'));
  i = await clicar(g5, 'confirmar g5', botao('arquiteto:confirmar'));
  let o5 = await obraAtual(g5);
  await new Promise(r => setTimeout(r, 120));
  i = await clicar(g5, 'pausar', botao(`arquiteto:pausar:${o5.id}`));
  o5 = await esperar(o5.id, ['pausada']);
  assert(o5.passo > 0 && o5.passo < o5.acoes.length, 'pausa não parou no meio');
  // "reinício": a obra fica marcada como rodando no banco e o bot volta
  await repo.atualizar(o5.id, { status: 'rodando' });
  await pedreiro.retomar();
  o5 = await esperar(o5.id, ['concluida']);
  const n5 = nomes(g5);
  assert.equal(new Set(n5).size + nomes(g5, TIPO.VOZ).length - new Set(nomes(g5, TIPO.VOZ)).size, n5.length, 'retomar duplicou canais');
  const p5 = o5.planta;
  assert.equal(g5.channels.cache.size, p5.categorias.length + p5.categorias.reduce((s, c) => s + c.canais.length, 0), 'retomar criou a mais ou a menos');
  ok('pausar no meio e retomar depois de reinício: termina sem duplicar nada');

  const g8 = mkServidor('g8');
  i = await clicar(g8, 'modelo g8', menu('arquiteto:modelo', 'mc'));
  i = await clicar(g8, 'confirmar g8', botao('arquiteto:confirmar'));
  let o8 = await obraAtual(g8);
  await new Promise(r => setTimeout(r, 150));
  i = await clicar(g8, 'cancelar', botao(`arquiteto:cancelar:${o8.id}`));
  o8 = await esperar(o8.id, ['desfeita']);
  assert.equal(g8.channels.cache.size, 0, 'cancelar deixou canais');
  assert.equal(g8.roles.cache.size, 2, 'cancelar deixou cargos');
  ok('cancelar no meio: desfaz o que já tinha feito');

  // ======================= 6) dois servidores ao mesmo tempo
  pedreiro.FILA.pausa = 0;
  const g6 = mkServidor('g6'), g7 = mkServidor('g7');
  await clicar(g6, 'modelo g6', menu('arquiteto:modelo', 'hospital'));
  await clicar(g7, 'modelo g7', menu('arquiteto:modelo', 'mecanica'));
  await Promise.all([clicar(g6, 'confirmar g6', botao('arquiteto:confirmar')), clicar(g7, 'confirmar g7', botao('arquiteto:confirmar'))]);
  i = await clicar(g6, 'segunda obra no mesmo servidor', botao('arquiteto:construir'));
  const [o6, o7] = await Promise.all([esperar((await obraAtual(g6)).id, ['concluida']), esperar((await obraAtual(g7)).id, ['concluida'])]);
  assert(Object.values(o6.ids).every(id => !g7.channels.cache.has(id)), 'obra de um servidor mexeu no outro');
  assert(nomes(g6).some(n => n.includes('plant')) || nomes(g6).length > 10, 'hospital incompleto');
  ok('dois servidores ao mesmo tempo: os dois prontos, sem misturar');

  // ======================= 7) descrever e personalizar
  const g9 = mkServidor('g9');
  i = await clicar(g9, 'descrever abre', botao('arquiteto:descrever'));
  i = await clicar(g9, 'descrever', modal('arquiteto:descrever_ok', { texto: 'Somos uma máfia chamada Famiglia Rossi, uns 80 membros, quero ficha, bate ponto e tribunal', nome: '' }));
  assert(texto(i).includes('Entendi') && texto(i).includes('Máfia'), 'não entendeu a descrição');
  const r9 = await repo.rascunho('g9');
  assert.equal(r9.tipo, 'mafia'); assert.equal(r9.tamanho, 'g'); assert.equal(r9.faccao, 'Famiglia Rossi');
  assert.deepEqual([...r9.modulos].sort(), ['ponto', 'rh', 'tribunal']);
  i = await clicar(g9, 'perso abre', botao('arquiteto:perso'));
  i = await clicar(g9, 'perso ok', modal('arquiteto:perso_ok', { nome: 'Bonde X', tipo: 'gangue', tamanho: 'p', estilo: 'militar', modo: 'somar' }));
  const r9b = await repo.rascunho('g9');
  assert(r9b.tipo === 'gangue' && r9b.estilo.preset === 'militar' && r9b.modo === 'somar', 'personalizar não aplicou');
  i = await clicar(g9, 'recomeçar', botao('arquiteto:recomecar'));
  assert(!(await repo.rascunho('g9')), 'recomeçar não apagou o rascunho');
  ok('descrever (sem IA) e personalizar');

  // não-admin não entra
  i = await clicar(g9, 'não-admin', { ...botao('arquiteto:inicio'), uid: 'u2' });
  assert(texto(i).includes('Acesso restrito'), 'membro comum abriu o Arquiteto');

  if (erros.length) { console.log(`\n✖ ${erros.length} problemas:`); for (const e of [...new Set(erros)].slice(0, 40)) console.log('  -', e); process.exit(1); }
  console.log(`\n${passos} interações do Arquiteto • nenhum problema`);
  process.exit(0);
})().catch(e => { console.error('✖ FALHOU:', e?.stack || e); if (erros.length) console.log([...new Set(erros)].slice(0, 20).join('\n')); process.exit(1); });
