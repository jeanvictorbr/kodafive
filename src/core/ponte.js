// Ponte com o site (kodastudios.pages.dev): o bot ABRE uma conexão WebSocket para fora, até a Cloudflare.
// Assim o banco continua na rede privada da Discloud e nenhuma porta precisa ser aberta.
// O site manda pedidos ({id, op, dados}); o bot confere a permissão de quem pediu, valida e responde.
//
// Variáveis: PONTE_URL (wss://.../ponte/ws) e PONTE_SECRET (o mesmo valor configurado no site).
const { ChannelType, PermissionFlagsBits: P } = require('discord.js');
const { env } = require('./env');
const { log, webhook } = require('./log');
const perms = require('./perms');
const cfgRepo = require('../repo/config');

const L = log('ponte');

// ---------------------------------------------------------------------------
// O que o site pode mexer. Só campos "seguros": canais de registro, cargos, textos e chaves.
// Canais onde o bot mantém um painel publicado (ponto, plantão, vitrines, organograma) ficam
// de fora: mudar só o ID deixaria o painel antigo órfão. Esses continuam pelo /kodafive.
// ---------------------------------------------------------------------------
const HORAS_MAX = [4, 6, 8, 10, 12, 16, 24];

const SECOES = [
  { id: 'faccao', titulo: 'Facção', desc: 'Nome usado nos painéis, cartões e assinaturas.', campos: [
    { chave: 'nome_faccao', tipo: 'texto', rotulo: 'Nome da facção', maxLen: 100 },
    { chave: 'rec_apelido_formato', tipo: 'texto', rotulo: 'Apelido de quem é aprovado', maxLen: 64, ajuda: 'Use {nome} e {id}. Ex.: {nome} | {id}' },
  ] },
  { id: 'rh', titulo: 'Recrutamento', desc: 'Para onde vão as fichas e quem pode aprovar.', campos: [
    { chave: 'canal_rh_id', tipo: 'canal', rotulo: 'Canal das fichas' },
    { chave: 'cargo_recrutador_id', tipo: 'cargo', rotulo: 'Cargo de recrutador' },
    { chave: 'cargo_aprovado_id', tipo: 'cargo', rotulo: 'Cargo dado ao aprovado' },
    { chave: 'painel_titulo', tipo: 'texto', rotulo: 'Título do painel', maxLen: 80, ajuda: 'Vale na próxima vez que o painel for publicado.' },
    { chave: 'painel_desc', tipo: 'textoLongo', rotulo: 'Texto de apresentação', maxLen: 1500 },
  ] },
  { id: 'ponto', titulo: 'Bate-ponto', campos: [
    { chave: 'canal_ponto_id', tipo: 'canal', rotulo: 'Canal de relatórios' },
    { chave: 'ponto_max_horas', tipo: 'opcao', rotulo: 'Fechar ponto esquecido após (horas)', opcoes: HORAS_MAX.map((h) => ({ valor: String(h), nome: `${h}h` })), padrao: 12 },
  ] },
  { id: 'farm', titulo: 'Farm', desc: 'Metas, ciclo e vitrine continuam no /kodafive.', campos: [
    { chave: 'canal_log_farm_id', tipo: 'canal', rotulo: 'Canal de registro das entregas' },
    { chave: 'farm_exigir_print', tipo: 'bool', rotulo: 'Exigir print na entrega', padrao: true },
  ] },
  { id: 'tribunal', titulo: 'Tribunal', campos: [
    { chave: 'canal_log_tribunal_id', tipo: 'canal', rotulo: 'Canal de registro das punições' },
    { chave: 'cargo_tribunal_id', tipo: 'cargo', rotulo: 'Cargo do Tribunal' },
    { chave: 'cargo_suspenso_id', tipo: 'cargo', rotulo: 'Cargo de suspenso' },
  ] },
  { id: 'plantao', titulo: 'Plantão', desc: 'A escala publicada continua no /kodafive.', campos: [
    { chave: 'plantao_log_id', tipo: 'canal', rotulo: 'Canal de registro dos plantões' },
    { chave: 'cargo_plantao_id', tipo: 'cargo', rotulo: 'Cargo da equipe de plantão' },
  ] },
  { id: 'alerta', titulo: 'Alerta geral', campos: [
    { chave: 'cargo_alerta_id', tipo: 'cargo', rotulo: 'Cargo que pode disparar alertas' },
  ] },
  { id: 'boletim', titulo: 'Boletim semanal', premium: true, desc: 'Toda segunda às 10h, o resumo da semana.', campos: [
    { chave: 'boletim_ativo', tipo: 'bool', rotulo: 'Boletim ligado', padrao: false },
    { chave: 'boletim_canal_id', tipo: 'canal', rotulo: 'Canal do boletim' },
  ] },
  { id: 'faq', titulo: 'Respostas automáticas', premium: true, desc: 'As palavras-chave são cadastradas no /kodafive.', campos: [
    { chave: 'faq_ativo', tipo: 'bool', rotulo: 'Respostas ligadas', padrao: true },
  ] },
];
const CAMPOS = new Map(SECOES.flatMap((s) => s.campos.map((c) => [c.chave, { ...c, premium: !!s.premium }])));
for (const k of CAMPOS.keys()) if (!cfgRepo.COLUNAS.has(k)) throw new Error(`ponte: campo ${k} não está em COLUNAS`);

const ID = /^\d{17,20}$/;
const TIPOS_TEXTO = new Set([ChannelType.GuildText, ChannelType.GuildAnnouncement]);

class Recusa extends Error { constructor(codigo, msg) { super(msg); this.codigo = codigo; } }

// ---------------------------------------------------------------------------
// Permissão: quem pede precisa ser admin (ou ter Gerenciar Servidor) NAQUELE servidor, agora.
// ---------------------------------------------------------------------------
async function exigirAdmin(client, gid, uid) {
  if (!ID.test(String(gid)) || !ID.test(String(uid))) throw new Recusa('invalido', 'Pedido inválido.');
  const guild = client.guilds.cache.get(gid);
  if (!guild) throw new Recusa('nao_encontrado', 'O KodaFive não está nesse servidor.');
  const membro = await guild.members.fetch({ user: uid, cache: false }).catch(() => null);
  if (!membro || !perms.ehAdmin(membro, guild, uid)) throw new Recusa('sem_permissao', 'Você precisa ser administrador (ou ter "Gerenciar servidor") nesse servidor.');
  return guild;
}

const icone = (g) => g.iconURL({ size: 128, extension: 'webp' }) || null;

function canaisDe(guild) {
  return [...guild.channels.cache.values()]
    .filter((c) => TIPOS_TEXTO.has(c.type))
    .sort((a, b) => (a.parent?.rawPosition ?? -1) - (b.parent?.rawPosition ?? -1) || a.rawPosition - b.rawPosition)
    .map((c) => ({ id: c.id, nome: c.name, categoria: c.parent?.name ?? null }));
}

function cargosDe(guild) {
  return [...guild.roles.cache.values()]
    .filter((r) => r.id !== guild.id && !r.managed)
    .sort((a, b) => b.position - a.position)
    .map((r) => ({ id: r.id, nome: r.name }));
}

function valorAtual(cfg, c) {
  const v = cfg[c.chave];
  if (c.tipo === 'bool') return v === null || v === undefined ? !!c.padrao : !!v;
  if (c.tipo === 'opcao') return v === null || v === undefined ? (c.padrao != null ? String(c.padrao) : null) : String(v);
  return v ?? null;
}

// Confere um valor vindo do site. Devolve o valor pronto para o banco ou lança Recusa.
function validar(guild, c, v) {
  const erro = (m) => new Recusa('invalido', `${c.rotulo}: ${m}`);
  switch (c.tipo) {
    case 'canal': {
      if (v === null || v === '') return null;
      const ch = ID.test(String(v)) ? guild.channels.cache.get(String(v)) : null;
      if (!ch || !TIPOS_TEXTO.has(ch.type)) throw erro('canal não encontrado.');
      const meus = ch.permissionsFor(guild.members.me);
      if (!meus?.has([P.ViewChannel, P.SendMessages])) throw erro(`o KodaFive não consegue escrever em #${ch.name}. Libere "Ver canal" e "Enviar mensagens" pra ele.`);
      return ch.id;
    }
    case 'cargo': {
      if (v === null || v === '') return null;
      const r = ID.test(String(v)) ? guild.roles.cache.get(String(v)) : null;
      if (!r || r.id === guild.id || r.managed) throw erro('cargo não encontrado.');
      return r.id;
    }
    case 'texto': case 'textoLongo': {
      if (v === null || v === '') return null;
      if (typeof v !== 'string') throw erro('texto inválido.');
      const t = v.trim();
      if (t.length > c.maxLen) throw erro(`no máximo ${c.maxLen} caracteres.`);
      return t || null;
    }
    case 'bool':
      if (typeof v !== 'boolean') throw erro('valor inválido.');
      return v;
    case 'opcao': {
      const ok = c.opcoes.find((o) => o.valor === String(v));
      if (!ok) throw erro('opção inválida.');
      return Number.isNaN(Number(ok.valor)) ? ok.valor : Number(ok.valor);
    }
    default: throw erro('tipo desconhecido.');
  }
}

// ---------------------------------------------------------------------------
// Operações
// ---------------------------------------------------------------------------
const OPS = {
  // lista os servidores (dentre os que o Discord disse que a pessoa administra) onde o bot está
  async servidores(client, { usuario, guilds }) {
    if (!ID.test(String(usuario)) || !Array.isArray(guilds)) throw new Recusa('invalido', 'Pedido inválido.');
    const lista = [];
    for (const gid of guilds.slice(0, 200)) {
      const g = client.guilds.cache.get(String(gid));
      if (!g) continue;
      const cfg = await cfgRepo.obter(g.id);
      lista.push({ id: g.id, nome: g.name, icone: icone(g), membros: g.memberCount, premium: await cfgRepo.premium(cfg) });
    }
    return lista.sort((a, b) => b.membros - a.membros);
  },

  async config(client, { guild: gid, usuario }) {
    const guild = await exigirAdmin(client, gid, usuario);
    const cfg = await cfgRepo.obter(guild.id);
    return {
      servidor: { id: guild.id, nome: guild.name, icone: icone(guild) },
      premium: { ativo: await cfgRepo.premium(cfg), expira: cfg.vip_expira_em ? new Date(cfg.vip_expira_em).toISOString() : null },
      secoes: SECOES.map((s) => ({ id: s.id, titulo: s.titulo, desc: s.desc, premium: !!s.premium,
        campos: s.campos.map(({ padrao, ...c }) => ({ ...c, valor: valorAtual(cfg, c) })) })),
      canais: canaisDe(guild),
      cargos: cargosDe(guild),
    };
  },

  async salvar(client, { guild: gid, usuario, patch }) {
    const guild = await exigirAdmin(client, gid, usuario);
    if (!patch || typeof patch !== 'object' || Array.isArray(patch)) throw new Recusa('invalido', 'Nada para gravar.');
    const cfg = await cfgRepo.obter(guild.id);
    const premium = await cfgRepo.premium(cfg);
    const limpo = {};
    for (const [k, v] of Object.entries(patch)) {
      const c = CAMPOS.get(k);
      if (!c) throw new Recusa('invalido', `Campo desconhecido: ${k}`);
      if (c.premium && !premium) throw new Recusa('invalido', `${c.rotulo} é do Premium.`);
      limpo[k] = validar(guild, c, v);
    }
    if (limpo.boletim_ativo === true && !(limpo.boletim_canal_id ?? cfg.boletim_canal_id)) {
      throw new Recusa('invalido', 'Escolha o canal do boletim antes de ligar.');
    }
    if (!Object.keys(limpo).length) return { valores: {} };
    const novo = await cfgRepo.salvar(guild.id, limpo); // grava e limpa o cache: vale na hora
    cfgRepo.auditar(guild.id, usuario, 'site.salvar', Object.keys(limpo).join(','));
    const valores = {};
    for (const k of Object.keys(limpo)) valores[k] = valorAtual(novo, CAMPOS.get(k));
    return { valores };
  },

  async premium(client, { guild: gid, usuario, chave }) {
    const guild = await exigirAdmin(client, gid, usuario);
    if (typeof chave !== 'string' || chave.length < 8 || chave.length > 50) throw new Recusa('invalido', 'Chave inválida.');
    const vip = require('../modules/vip');
    const r = await vip.resgatar(guild.id, usuario, chave.toUpperCase().replace(/\s+/g, ''));
    if (r.erro) throw new Recusa('invalido', r.erro);
    cfgRepo.invalidar(guild.id);
    cfgRepo.auditar(guild.id, usuario, 'vip.ativar.site', chave.slice(0, 9) + '…');
    webhook({ title: 'Premium ativado pelo site', color: 0xFACC15, description: `**${guild.name}** (\`${guild.id}\`)\npor <@${usuario}> • ${r.dias > 0 ? `${r.dias} dias` : 'vitalício'}` });
    return { expira: r.expira ? new Date(r.expira).toISOString() : null, dias: r.dias };
  },
};

// ---------------------------------------------------------------------------
// Conexão (reconecta sozinha, com espera crescente)
// ---------------------------------------------------------------------------
let ws = null, tentativas = 0, ultimoSinal = 0, timers = [];

function enviar(obj) { if (ws?.readyState === 1) ws.send(JSON.stringify(obj)); }

function status(client) {
  enviar({ tipo: 'status', dados: { servidores: client.guilds.cache.size, versao: env.version, ping: client.ws.ping } });
}

async function tratar(client, m) {
  if (m.tipo === 'pronto') { tentativas = 0; L.info('conectada ao site'); status(client); return; }
  if (m.tipo === 'pong') return;
  if (typeof m.id !== 'string' || !OPS[m.op]) {
    if (m.id) enviar({ id: m.id, ok: false, codigo: 'invalido', erro: 'Operação desconhecida.' });
    return;
  }
  try {
    const dados = await OPS[m.op](client, m.dados || {});
    enviar({ id: m.id, ok: true, dados });
  } catch (e) {
    if (!(e instanceof Recusa)) L.error(`falha em ${m.op}`, e?.stack || e);
    enviar({ id: m.id, ok: false, codigo: e.codigo || 'erro', erro: e instanceof Recusa ? e.message : 'Erro interno no bot. Tente de novo.' });
  }
}

function conectar(client) {
  const url = env.ponteUrl;
  try { ws = new WebSocket(url); } catch (e) { L.error('URL da ponte inválida', e.message); return; }
  ws.addEventListener('open', () => { ultimoSinal = Date.now(); ws.send(JSON.stringify({ tipo: 'auth', segredo: env.ponteSecret })); });
  ws.addEventListener('message', (ev) => {
    ultimoSinal = Date.now();
    let m; try { m = JSON.parse(String(ev.data)); } catch { return; }
    tratar(client, m);
  });
  ws.addEventListener('close', (ev) => {
    ws = null;
    const espera = Math.min(60, 2 ** Math.min(tentativas++, 6));
    if (ev.code === 4003) L.error('o site recusou o PONTE_SECRET (confira se é igual nos dois lados)');
    else L.warn(`ponte fechada (${ev.code}${ev.reason ? `: ${ev.reason}` : ''}); reconectando em ${espera}s`);
    timers.push(setTimeout(() => conectar(client), espera * 1000));
  });
  ws.addEventListener('error', () => {}); // o 'close' vem logo depois e cuida da reconexão
}

function iniciar(client) {
  if (!env.ponteUrl || !env.ponteSecret) { L.info('ponte desligada (PONTE_URL/PONTE_SECRET vazios)'); return; }
  if (typeof WebSocket !== 'function') { L.error('este Node não tem WebSocket nativo (precisa do Node 22 ou mais novo); ponte desligada'); return; }
  conectar(client);
  // batimento: mantém a linha viva e detecta conexão "zumbi"
  timers.push(setInterval(() => {
    if (!ws) return;
    if (Date.now() - ultimoSinal > 75_000) { L.warn('ponte sem sinal há 75s; reabrindo'); ws.close(4100, 'sem sinal'); return; }
    enviar({ tipo: 'ping' });
  }, 30_000));
  timers.push(setInterval(() => status(client), 60_000));
}

function parar() { timers.forEach((t) => clearTimeout(t)); timers = []; ws?.close(1000, 'desligando'); }

module.exports = { iniciar, parar, OPS, SECOES, Recusa };
