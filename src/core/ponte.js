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
const db = require('./db');
const T = require('../ui/theme');

const L = log('ponte');

// ---------------------------------------------------------------------------
// O que o site pode mexer: um registro por módulo. Cada campo diz onde mora:
//   - sem "tabela": coluna de server_config (chave = coluna)
//   - com "tabela": coluna da tabela própria do módulo (chave = "<modulo>.<coluna>")
// "publicar" = módulo com painel público (publicarEm); "painel" = colunas onde o ID da mensagem fica salvo.
// ---------------------------------------------------------------------------
const HORAS_MAX = [4, 6, 8, 10, 12, 16, 24];
const op = (lista) => lista.map(([valor, nome]) => ({ valor: String(valor), nome }));

const SECOES = [
  { id: 'faccao', grupo: 'Base', titulo: 'Identidade', icone: 'id', desc: 'Nome usado nos painéis, cartões e assinaturas.', campos: [
    { chave: 'nome_faccao', tipo: 'texto', rotulo: 'Nome da facção', maxLen: 100 },
    { chave: 'rec_apelido_formato', tipo: 'texto', rotulo: 'Apelido de quem é aprovado', maxLen: 64, ajuda: 'Use {nome} e {id}. Ex.: {nome} | {id}' },
    { chave: 'painel_rodape', tipo: 'texto', rotulo: 'Rodapé dos painéis', maxLen: 200 },
  ] },
  { id: 'rh', grupo: 'Pessoas', titulo: 'Recrutamento', icone: 'rh', publicar: 'rh', desc: 'Painel de alistamento, para onde vão as fichas e quem aprova.', campos: [
    { chave: 'canal_rh_id', tipo: 'canal', rotulo: 'Canal das fichas' },
    { chave: 'cargo_recrutador_id', tipo: 'cargo', rotulo: 'Cargo de recrutador' },
    { chave: 'cargo_aprovado_id', tipo: 'cargo', rotulo: 'Cargo dado ao aprovado' },
    { chave: 'painel_titulo', tipo: 'texto', rotulo: 'Título do painel', maxLen: 80 },
    { chave: 'painel_desc', tipo: 'textoLongo', rotulo: 'Texto de apresentação', maxLen: 1500 },
    { chave: 'painel_banner', tipo: 'url', rotulo: 'Banner do painel (link da imagem)', maxLen: 255 },
  ] },
  { id: 'ponto', grupo: 'Operação', titulo: 'Bate-ponto', icone: 'ponto', publicar: 'ponto', painel: ['ponto_msg_canal_id', 'ponto_msg_id'], desc: 'Entrada e saída de serviço, relatórios e ranking de horas.', campos: [
    { chave: 'canal_ponto_id', tipo: 'canal', rotulo: 'Canal de relatórios' },
    { chave: 'ponto_max_horas', tipo: 'opcao', rotulo: 'Fechar ponto esquecido após', opcoes: HORAS_MAX.map((h) => ({ valor: String(h), nome: `${h}h` })), padrao: 12 },
  ] },
  { id: 'farm', grupo: 'Operação', titulo: 'Farm', icone: 'farm', publicar: 'farm', painel: ['canal_vitrine_farm', 'msg_vitrine_farm'], lista: 'metas', desc: 'Metas por ciclo, entregas com print e vitrine pública.', campos: [
    { chave: 'canal_log_farm_id', tipo: 'canal', rotulo: 'Canal de registro das entregas' },
    { chave: 'farm_exigir_print', tipo: 'bool', rotulo: 'Exigir print na entrega', padrao: true },
    { chave: 'farm_modo', tipo: 'opcao', rotulo: 'Modo das metas', opcoes: op([['individual', 'Individual'], ['coletiva', 'Coletiva']]), padrao: 'individual' },
    { chave: 'ciclo_farm', tipo: 'opcao', rotulo: 'Ciclo', opcoes: op([['diario', 'Diário'], ['semanal', 'Semanal'], ['quinzenal', 'Quinzenal'], ['mensal', 'Mensal']]), padrao: 'semanal' },
    { chave: 'farm_reset_dia', tipo: 'numero', rotulo: 'Dia do reinício', min: 0, max: 28, padrao: 1, ajuda: 'Semanal/quinzenal: 0 = domingo … 6 = sábado. Mensal: dia do mês (1 a 28).' },
    { chave: 'farm_reset_hora', tipo: 'numero', rotulo: 'Hora do reinício (Brasília)', min: 0, max: 23, padrao: 0 },
  ] },
  { id: 'plantao', grupo: 'Operação', titulo: 'Plantão', icone: 'plantao', publicar: 'plantao', painel: ['plantao_msg_canal_id', 'plantao_msg_id'], desc: 'Escala de quem está de plantão agora e nos próximos dias.', campos: [
    { chave: 'plantao_log_id', tipo: 'canal', rotulo: 'Canal de registro dos plantões' },
    { chave: 'cargo_plantao_id', tipo: 'cargo', rotulo: 'Cargo da equipe de plantão' },
    { chave: 'plantao_banner', tipo: 'url', rotulo: 'Banner do painel (link da imagem)', maxLen: 500 },
    { chave: 'plantao_desc', tipo: 'textoLongo', rotulo: 'Texto do painel', maxLen: 1500 },
  ] },
  { id: 'tribunal', grupo: 'Ordem', titulo: 'Tribunal', icone: 'tribunal', desc: 'Advertências, suspensões e o registro de cada punição.', campos: [
    { chave: 'canal_log_tribunal_id', tipo: 'canal', rotulo: 'Canal de registro das punições' },
    { chave: 'cargo_tribunal_id', tipo: 'cargo', rotulo: 'Cargo do Tribunal' },
    { chave: 'cargo_suspenso_id', tipo: 'cargo', rotulo: 'Cargo de suspenso' },
  ] },
  { id: 'alerta', grupo: 'Ordem', titulo: 'Alerta geral', icone: 'alerta', desc: 'Quem pode disparar o alerta para toda a facção.', campos: [
    { chave: 'cargo_alerta_id', tipo: 'cargo', rotulo: 'Cargo que pode disparar alertas' },
  ] },
  { id: 'tags', grupo: 'Pessoas', titulo: 'Tags de cargo', icone: 'tags', lista: 'tags', desc: 'Prefixo no apelido de acordo com o cargo. Ex.: [LDR] Fulano.', campos: [] },
  { id: 'organo', grupo: 'Pessoas', titulo: 'Organograma', icone: 'organo', publicar: 'organo', painel: ['organograma_canal_id', 'organograma_msg_id'], desc: 'A hierarquia da facção num painel público. Os cargos são escolhidos no /kodafive.', campos: [] },
  { id: 'aliancas', grupo: 'Pessoas', titulo: 'Alianças', icone: 'aliancas', publicar: 'aliancas', painel: ['canal_vitrine_id', 'msg_vitrine_id'], desc: 'Vitrine de aliados e rivais. Os cadastros são feitos no /kodafive.', campos: [] },
  { id: 'sugestoes', grupo: 'Premium', premium: true, titulo: 'Sugestões', icone: 'sugestoes', publicar: 'sugestoes', tabela: 'config_sugestao', desc: 'Caixa de ideias com análise em tópico privado e resposta por DM.', campos: [
    { chave: 'canal_analise_id', tipo: 'canal', rotulo: 'Canal de análise (liderança)' },
    { chave: 'banner_url', tipo: 'url', rotulo: 'Banner da caixa (link da imagem)', maxLen: 500 },
    { chave: 'descricao', tipo: 'textoLongo', rotulo: 'Texto da caixa', maxLen: 1500 },
  ] },
  { id: 'promocao', grupo: 'Premium', premium: true, titulo: 'Promoção automática', icone: 'promocao', tabela: 'promo_config', lista: 'regras', desc: 'Todo dia às 12h o bot confere quem bateu as metas e sugere a promoção. Nunca promove sozinho.', campos: [
    { chave: 'ativo', tipo: 'bool', rotulo: 'Promoção automática ligada', padrao: false },
    { chave: 'canal_id', tipo: 'canal', rotulo: 'Canal das sugestões (liderança)' },
    { chave: 'cargo_aprovador_id', tipo: 'cargo', rotulo: 'Cargo que pode aprovar' },
    { chave: 'canal_anuncio_id', tipo: 'canal', rotulo: 'Canal do anúncio público' },
    { chave: 'remover_anterior', tipo: 'bool', rotulo: 'Tirar o cargo anterior ao promover', padrao: true },
  ] },
  { id: 'expurgo', grupo: 'Premium', premium: true, titulo: 'Expurgo de inativos', icone: 'expurgo', tabela: 'config_expurgo', desc: 'Aviso por DM antes e, depois, uma única ação para quem sumiu.', campos: [
    { chave: 'ativo', tipo: 'bool', rotulo: 'Expurgo automático ligado', padrao: false },
    { chave: 'dias_sem_ponto', tipo: 'numero', rotulo: 'Dias sem bater ponto', min: 0, max: 365, padrao: 30, ajuda: '0 = não conta.' },
    { chave: 'dias_sem_farm', tipo: 'numero', rotulo: 'Dias sem entregar farm', min: 0, max: 365, padrao: 30, ajuda: '0 = não conta.' },
    { chave: 'aviso_dias', tipo: 'numero', rotulo: 'Dias de aviso antes da ação', min: 0, max: 30, padrao: 5 },
    { chave: 'cargo_remover_id', tipo: 'cargo', rotulo: 'Cargo que sai (padrão: cargo de aprovado)' },
    { chave: 'cargo_aplicar_id', tipo: 'cargo', rotulo: 'Cargo aplicado em quem sai' },
    { chave: 'cargo_manter_id', tipo: 'cargo', rotulo: 'Cargo imune' },
    { chave: 'canal_log_id', tipo: 'canal', rotulo: 'Canal de registro' },
  ] },
  { id: 'boletim', grupo: 'Premium', premium: true, titulo: 'Boletim semanal', icone: 'boletim', desc: 'Toda segunda às 10h, o resumo da semana.', campos: [
    { chave: 'boletim_ativo', tipo: 'bool', rotulo: 'Boletim ligado', padrao: false },
    { chave: 'boletim_canal_id', tipo: 'canal', rotulo: 'Canal do boletim' },
  ] },
  { id: 'faq', grupo: 'Premium', premium: true, titulo: 'Respostas automáticas', icone: 'faq', lista: 'respostas', desc: 'Quando alguém escrever a palavra-chave, o bot responde na hora.', campos: [
    { chave: 'faq_ativo', tipo: 'bool', rotulo: 'Respostas ligadas', padrao: true },
  ] },
];
const TABELAS = new Set(['config_sugestao', 'promo_config', 'config_expurgo']);
const CAMPOS = new Map();
for (const s of SECOES) {
  if (s.tabela && !TABELAS.has(s.tabela)) throw new Error(`ponte: tabela ${s.tabela} não liberada`);
  for (const c of s.campos) {
    const chave = s.tabela ? `${s.id}.${c.chave}` : c.chave;
    if (!s.tabela && !cfgRepo.COLUNAS.has(c.chave)) throw new Error(`ponte: campo ${c.chave} não está em COLUNAS`);
    if (CAMPOS.has(chave)) throw new Error(`ponte: campo repetido ${chave}`);
    CAMPOS.set(chave, { ...c, chave, coluna: c.chave, tabela: s.tabela || null, secao: s.id, premium: !!s.premium });
  }
}
const PUBLICAVEIS = new Map(SECOES.filter((s) => s.publicar).map((s) => [s.id, s]));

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

function valorAtual(linha, c) {
  const v = linha?.[c.coluna];
  const vazio = v === null || v === undefined || v === '';
  if (c.tipo === 'bool') return vazio ? !!c.padrao : !!v;
  if (c.tipo === 'opcao') return vazio ? (c.padrao != null ? String(c.padrao) : null) : String(v);
  if (c.tipo === 'numero') return vazio ? (c.padrao ?? null) : Number(v);
  return vazio ? null : v;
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
    case 'url': {
      if (v === null || v === '') return null;
      if (typeof v !== 'string' || v.length > c.maxLen) throw erro(`no máximo ${c.maxLen} caracteres.`);
      let u; try { u = new URL(v.trim()); } catch { throw erro('link inválido.'); }
      if (u.protocol !== 'https:') throw erro('o link precisa começar com https://');
      return u.toString();
    }
    case 'numero': {
      if (v === null || v === '') return c.padrao ?? null;
      const n = Number(v);
      if (!Number.isInteger(n) || n < (c.min ?? 0) || n > (c.max ?? 1e9)) throw erro(`use um número inteiro de ${c.min ?? 0} a ${c.max ?? 1e9}.`);
      return n;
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

// linhas das tabelas próprias dos módulos (o nome da tabela vem do registro, nunca de fora)
async function linhasProprias(gid) {
  const out = {};
  for (const s of SECOES) if (s.tabela) out[s.id] = (await db.one(`SELECT * FROM ${s.tabela} WHERE guild_id = $1`, [gid])) || {};
  return out;
}

async function gravarTabela(tabela, gid, patch) {
  const k = Object.keys(patch);
  if (!k.length) return;
  await db.query(`INSERT INTO ${tabela} (guild_id) VALUES ($1) ON CONFLICT DO NOTHING`, [gid]);
  await db.query(`UPDATE ${tabela} SET ${k.map((c, i) => `${c} = $${i + 2}`).join(', ')} WHERE guild_id = $1`, [gid, ...k.map((c) => patch[c])]);
}

const corDe = (id) => `#${((T.MODULOS[id]?.cor ?? T.MARCA.cor) >>> 0).toString(16).padStart(6, '0')}`;

// mensagem do painel publicado (quando o módulo guarda o ID)
function painelPublicado(s, cfg, guild) {
  if (!s.painel) return null;
  const [canal, msg] = s.painel.map((k) => cfg[k]);
  if (!canal || !msg) return null;
  const ch = guild.channels.cache.get(canal);
  return { canal, canalNome: ch?.name ?? null, msg, url: `https://discord.com/channels/${guild.id}/${canal}/${msg}` };
}

// nome legível de um membro (sem buscar na API: só o que já está em cache)
function nomeDe(guild, uid) {
  const m = guild.members?.cache?.get?.(uid);
  const u = m?.user || guild.client?.users?.cache?.get?.(uid);
  return { id: uid, nome: m?.displayName || u?.globalName || u?.username || `…${String(uid).slice(-4)}`,
    avatar: (m || u)?.displayAvatarURL?.({ size: 64, extension: 'webp' }) || null };
}

// ---------------------------------------------------------------------------
// Listas editáveis (metas, tags, respostas, regras de promoção)
// ---------------------------------------------------------------------------
const num = (v, max) => { const n = Number(v); return Number.isInteger(n) && n >= 0 && n <= max ? n : null; };
const LISTAS = {
  metas: {
    premium: false, limite: 25,
    ler: (gid) => db.rows('SELECT id, item_nome, meta_quantidade FROM meta_farm_config WHERE guild_id = $1 ORDER BY id', [gid]),
    async criar(guild, it) {
      const item = typeof it.item_nome === 'string' ? it.item_nome.trim().slice(0, 60) : '';
      const qtd = num(it.meta_quantidade, 9_999_999);
      if (!item) throw new Recusa('invalido', 'Dê um nome ao item.');
      if (!qtd) throw new Recusa('invalido', 'A quantidade precisa ser um número maior que zero.');
      await db.query('INSERT INTO meta_farm_config (guild_id, item_nome, meta_quantidade) VALUES ($1,$2,$3)', [guild.id, item, qtd]);
    },
    remover: (guild, id) => db.query('DELETE FROM meta_farm_config WHERE id = $1 AND guild_id = $2', [id, guild.id]),
    depois: (guild) => require('../modules/farm').atualizarVitrine?.(guild.client, guild.id),
  },
  tags: {
    premium: false, limite: 50,
    ler: (gid) => db.rows('SELECT id, cargo_id, tag FROM cargo_tags WHERE guild_id = $1 ORDER BY id', [gid]),
    async criar(guild, it) {
      const r = ID.test(String(it.cargo_id)) ? guild.roles.cache.get(String(it.cargo_id)) : null;
      if (!r || r.id === guild.id || r.managed) throw new Recusa('invalido', 'Escolha um cargo válido.');
      const tag = `[${String(it.tag ?? '').replace(/[[\]]/g, '').trim().slice(0, 10)}]`;
      if (tag === '[]') throw new Recusa('invalido', 'A tag não pode ficar vazia.');
      await db.query('INSERT INTO cargo_tags (guild_id, cargo_id, tag) VALUES ($1,$2,$3) ON CONFLICT (guild_id, cargo_id) DO UPDATE SET tag = $3', [guild.id, r.id, tag]);
    },
    remover: (guild, id) => db.query('DELETE FROM cargo_tags WHERE id = $1 AND guild_id = $2', [id, guild.id]),
    depois: (guild) => require('../modules/tags').invalidar?.(guild.id),
  },
  respostas: {
    premium: true, limite: 20,
    ler: (gid) => db.rows('SELECT id, palavra_chave, resposta FROM auto_resposta WHERE guild_id = $1 ORDER BY id', [gid]),
    async criar(guild, it) {
      const chave = typeof it.palavra_chave === 'string' ? it.palavra_chave.trim().slice(0, 40) : '';
      const resp = typeof it.resposta === 'string' ? it.resposta.trim().slice(0, 1500) : '';
      if (!chave || !resp) throw new Recusa('invalido', 'Preencha a palavra-chave e a resposta.');
      await db.query('INSERT INTO auto_resposta (guild_id, palavra_chave, resposta) VALUES ($1,$2,$3) ON CONFLICT (guild_id, palavra_chave) DO UPDATE SET resposta = $3', [guild.id, chave, resp]);
    },
    remover: (guild, id) => db.query('DELETE FROM auto_resposta WHERE id = $1 AND guild_id = $2', [id, guild.id]),
    depois: (guild) => require('../modules/faq').invalidar?.(guild.id),
  },
  regras: {
    premium: true, limite: 10,
    ler: (gid) => db.rows('SELECT id, cargo_de_id, cargo_para_id, horas_min, farm_min, nivel_min, dias_min, conduta FROM promo_regras WHERE guild_id = $1 ORDER BY id', [gid]),
    async criar(guild, it) {
      const cargo = (v) => { const r = ID.test(String(v)) ? guild.roles.cache.get(String(v)) : null; return r && r.id !== guild.id && !r.managed ? r.id : null; };
      const de = cargo(it.cargo_de_id), para = cargo(it.cargo_para_id);
      if (!de || !para) throw new Recusa('invalido', 'Escolha o cargo atual e o cargo novo.');
      if (de === para) throw new Recusa('invalido', 'O cargo novo precisa ser diferente do atual.');
      const r = { horas: num(it.horas_min ?? 0, 720), farm: num(it.farm_min ?? 0, 1_000_000_000), nivel: num(it.nivel_min ?? 0, 500), dias: num(it.dias_min ?? 0, 3650) };
      if (Object.values(r).some((x) => x === null)) throw new Recusa('invalido', 'Metas inválidas (use números inteiros).');
      if (!r.horas && !r.farm && !r.nivel && !r.dias) throw new Recusa('invalido', 'Defina pelo menos uma meta (horas, farm, nível ou dias no servidor).');
      const conduta = ['limpa', 'sem_susp', 'ignorar'].includes(it.conduta) ? it.conduta : 'limpa';
      await db.query(`INSERT INTO promo_regras (guild_id, cargo_de_id, cargo_para_id, horas_min, farm_min, nivel_min, dias_min, conduta)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT (guild_id, cargo_de_id) DO UPDATE
        SET cargo_para_id = $3, horas_min = $4, farm_min = $5, nivel_min = $6, dias_min = $7, conduta = $8`,
      [guild.id, de, para, r.horas, r.farm, r.nivel, r.dias, conduta]);
    },
    remover: (guild, id) => db.query('DELETE FROM promo_regras WHERE id = $1 AND guild_id = $2', [id, guild.id]),
    depois: (guild) => require('../modules/promocao').esquecerEscada?.(guild.id),
  },
};

// ---------------------------------------------------------------------------
// Telemetria: números ao vivo e o fluxo de acontecimentos do servidor
// ---------------------------------------------------------------------------
const ACOES = {
  'site.salvar': 'mudou a configuração pelo site', 'site.publicar': 'publicou um painel pelo site', 'site.lista': 'editou uma lista pelo site',
  'vip.ativar': 'ativou o Premium', 'vip.ativar.site': 'ativou o Premium pelo site', 'rh.aprovar': 'aprovou uma ficha', 'rh.reprovar': 'reprovou uma ficha',
  'farm.reset': 'reiniciou o ciclo de farm', 'farm.remover_meta': 'removeu uma meta de farm', 'ponto.forcar': 'fechou o ponto de alguém',
  'alerta.disparar': 'disparou um alerta geral', 'tribunal.revogar': 'revogou uma punição', 'promocao.promover': 'aprovou uma promoção',
  'expurgo.manual': 'rodou o expurgo', 'arquiteto.obra': 'montou o servidor com o Arquiteto',
};

async function feed(guild, limite = 40) {
  const gid = guild.id;
  const rows = await db.rows(`
    SELECT * FROM (
      SELECT 'ponto_in' AS t, user_id, entrada AS em, NULL::text AS extra FROM bate_ponto WHERE guild_id = $1
      UNION ALL SELECT 'ponto_out', user_id, saida, CASE WHEN fechado_auto THEN 'auto' END FROM bate_ponto WHERE guild_id = $1 AND saida IS NOT NULL
      UNION ALL SELECT 'ficha', user_id, data_registro, nome_rp FROM recrutamento WHERE guild_id = $1
      UNION ALL SELECT 'ficha_' || status, COALESCE(decidido_por, user_id), decidido_em, user_id FROM recrutamento WHERE guild_id = $1 AND decidido_em IS NOT NULL
      UNION ALL SELECT 'farm', user_id, data_registro, quantidade::text FROM entregas_farm WHERE guild_id = $1
      UNION ALL SELECT 'conduta', user_id, data, tipo FROM conduta WHERE guild_id = $1
      UNION ALL SELECT 'plantao', user_id, inicio, cargo FROM plantao WHERE guild_id = $1 AND COALESCE(tipo, 'agora') = 'agora'
      UNION ALL SELECT 'sugestao', user_id, criada_em, titulo FROM sugestoes WHERE guild_id = $1
      UNION ALL SELECT 'acao', user_id, criado_em, acao FROM auditoria WHERE guild_id = $1
    ) x WHERE em IS NOT NULL ORDER BY em DESC LIMIT $2`, [gid, limite]);
  return rows.map((r) => {
    const quem = nomeDe(guild, r.user_id).nome;
    let txt, tom = 'neutro';
    switch (r.t) {
      case 'ponto_in': txt = `${quem} entrou em serviço`; tom = 'ok'; break;
      case 'ponto_out': txt = `${quem} saiu de serviço${r.extra === 'auto' ? ' (fechado sozinho)' : ''}`; break;
      case 'ficha': txt = `nova ficha de ${r.extra || quem}`; tom = 'aviso'; break;
      case 'ficha_aprovado': txt = `${quem} aprovou a ficha de ${nomeDe(guild, r.extra).nome}`; tom = 'ok'; break;
      case 'ficha_reprovado': txt = `${quem} reprovou a ficha de ${nomeDe(guild, r.extra).nome}`; tom = 'alerta'; break;
      case 'farm': txt = `${quem} entregou ${r.extra} de farm`; break;
      case 'conduta': txt = `${quem} recebeu ${r.extra === 'suspensao' ? 'uma suspensão' : r.extra === 'advertencia' ? 'uma advertência' : r.extra}`; tom = 'alerta'; break;
      case 'plantao': txt = `${quem} assumiu o plantão (${r.extra})`; tom = 'ok'; break;
      case 'sugestao': txt = `${quem} enviou a sugestão "${String(r.extra).slice(0, 60)}"`; break;
      case 'acao': txt = `${quem} ${ACOES[r.extra] || r.extra}`; tom = 'sistema'; break;
      default: txt = `${quem}: ${r.t}`;
    }
    return { t: r.t.startsWith('ficha_') ? 'ficha' : r.t, em: new Date(r.em).toISOString(), txt, tom };
  });
}

async function resumo(guild) {
  const gid = guild.id;
  const cfg = await cfgRepo.obter(gid);
  const inicioFarm = cfg.farm_ciclo_inicio || new Date(0);
  const [servico, fichas, farm, plantao, punicoes, sugest, horas, top, metas] = await Promise.all([
    db.rows("SELECT user_id, entrada FROM bate_ponto WHERE guild_id = $1 AND status = 'aberto' ORDER BY entrada ASC LIMIT 30", [gid]),
    db.one("SELECT COUNT(*)::int AS n FROM recrutamento WHERE guild_id = $1 AND status = 'pendente'", [gid]),
    db.one(`SELECT COUNT(*) FILTER (WHERE status = 'pendente')::int AS pendentes,
      COALESCE(SUM(quantidade) FILTER (WHERE status = 'validado'), 0)::int AS validado, COUNT(DISTINCT user_id)::int AS membros
      FROM entregas_farm WHERE guild_id = $1 AND data_registro >= $2`, [gid, inicioFarm]),
    db.rows("SELECT user_id, cargo, inicio FROM plantao WHERE guild_id = $1 AND status = 'ativo' AND COALESCE(tipo, 'agora') = 'agora' ORDER BY inicio LIMIT 10", [gid]),
    db.one("SELECT COUNT(*) FILTER (WHERE tipo = 'suspensao')::int AS suspensos, COUNT(*)::int AS total FROM conduta WHERE guild_id = $1 AND ativa = true", [gid]),
    db.one("SELECT COUNT(*)::int AS n FROM sugestoes WHERE guild_id = $1 AND status IN ('pendente','analise')", [gid]),
    db.rows(`SELECT to_char(date_trunc('day', entrada), 'YYYY-MM-DD') AS dia, SUM(EXTRACT(EPOCH FROM (COALESCE(saida, NOW()) - entrada)))::int AS seg
      FROM bate_ponto WHERE guild_id = $1 AND entrada > NOW() - INTERVAL '14 days' GROUP BY 1 ORDER BY 1`, [gid]),
    db.rows(`SELECT user_id, SUM(EXTRACT(EPOCH FROM (COALESCE(saida, NOW()) - entrada)))::int AS seg
      FROM bate_ponto WHERE guild_id = $1 AND entrada > NOW() - INTERVAL '7 days' GROUP BY user_id ORDER BY seg DESC LIMIT 5`, [gid]),
    db.rows(`SELECT m.item_nome, m.meta_quantidade, COALESCE(SUM(e.quantidade) FILTER (WHERE e.status = 'validado'), 0)::int AS total
      FROM meta_farm_config m LEFT JOIN entregas_farm e ON e.meta_id = m.id AND e.data_registro >= $2
      WHERE m.guild_id = $1 GROUP BY m.id ORDER BY m.id LIMIT 8`, [gid, inicioFarm]),
  ]);
  // 14 dias de horas de ponto (dias sem registro = 0)
  const porDia = new Map(horas.map((h) => [h.dia, h.seg]));
  const serie = [];
  for (let i = 13; i >= 0; i--) {
    const d = new Date(Date.now() - i * 86_400_000).toISOString().slice(0, 10);
    serie.push({ dia: d, horas: Math.round(((porDia.get(d) || 0) / 3600) * 10) / 10 });
  }
  return {
    em: new Date().toISOString(),
    membros: guild.memberCount,
    servico: servico.map((s) => ({ ...nomeDe(guild, s.user_id), desde: new Date(s.entrada).toISOString() })),
    fichas: fichas.n,
    farm: { ...farm, ciclo: cfg.ciclo_farm || 'semanal', desde: new Date(inicioFarm).toISOString(), metas,
      individual: (cfg.farm_modo || 'individual') === 'individual' },
    plantao: plantao.map((p) => ({ ...nomeDe(guild, p.user_id), cargo: p.cargo, desde: new Date(p.inicio).toISOString() })),
    punicoes: punicoes,
    sugestoes: sugest.n,
    horas: serie,
    top: top.map((t) => ({ ...nomeDe(guild, t.user_id), horas: Math.round((t.seg / 3600) * 10) / 10 })),
    bot: { ping: guild.client?.ws?.ping ?? null, versao: env.version ?? null },
  };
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
    const proprias = await linhasProprias(guild.id);
    return {
      servidor: { id: guild.id, nome: guild.name, icone: icone(guild), membros: guild.memberCount },
      bot: { nome: guild.members?.me?.displayName || client.user?.username || 'KodaFive', avatar: client.user?.displayAvatarURL?.({ size: 128, extension: 'webp' }) || null },
      premium: { ativo: await cfgRepo.premium(cfg), expira: cfg.vip_expira_em ? new Date(cfg.vip_expira_em).toISOString() : null },
      secoes: SECOES.map((s) => ({ id: s.id, grupo: s.grupo, titulo: s.titulo, icone: s.icone, desc: s.desc, premium: !!s.premium,
        publicar: !!s.publicar, rastreia: !!s.painel, banner: s.publicar ? T.banner(s.id) : null, cor: corDe(s.id), lista: s.lista || null, publicado: painelPublicado(s, cfg, guild),
        campos: s.campos.map(({ padrao, ...c }) => {
          const k = s.tabela ? `${s.id}.${c.chave}` : c.chave;
          return { ...c, chave: k, valor: valorAtual(s.tabela ? proprias[s.id] : cfg, CAMPOS.get(k)) };
        }) })),
      canais: canaisDe(guild),
      cargos: cargosDe(guild),
    };
  },

  async salvar(client, { guild: gid, usuario, patch }) {
    const guild = await exigirAdmin(client, gid, usuario);
    if (!patch || typeof patch !== 'object' || Array.isArray(patch)) throw new Recusa('invalido', 'Nada para gravar.');
    const cfg = await cfgRepo.obter(guild.id);
    const premium = await cfgRepo.premium(cfg);
    const base = {}, porTabela = {};
    for (const [k, v] of Object.entries(patch)) {
      const c = CAMPOS.get(k);
      if (!c) throw new Recusa('invalido', `Campo desconhecido: ${k}`);
      if (c.premium && !premium) throw new Recusa('invalido', `${c.rotulo} é do Premium.`);
      const val = validar(guild, c, v);
      if (c.tabela) (porTabela[c.tabela] ??= {})[c.coluna] = val;
      else base[k] = val;
    }
    if (base.boletim_ativo === true && !(base.boletim_canal_id ?? cfg.boletim_canal_id)) {
      throw new Recusa('invalido', 'Escolha o canal do boletim antes de ligar.');
    }
    if (porTabela.promo_config?.ativo === true) {
      const atual = (await db.one('SELECT canal_id FROM promo_config WHERE guild_id = $1', [guild.id])) || {};
      if (!(porTabela.promo_config.canal_id ?? atual.canal_id)) throw new Recusa('invalido', 'Escolha o canal das sugestões de promoção antes de ligar.');
    }
    const chaves = Object.keys(patch);
    if (!chaves.length) return { valores: {} };
    if (Object.keys(base).length) await cfgRepo.salvar(guild.id, base); // grava e limpa o cache: vale na hora
    for (const [t, p] of Object.entries(porTabela)) await gravarTabela(t, guild.id, p);
    if ('faq_ativo' in base) require('../modules/faq').invalidar?.(guild.id);
    cfgRepo.auditar(guild.id, usuario, 'site.salvar', chaves.join(','));
    const novo = await cfgRepo.obter(guild.id);
    const proprias = await linhasProprias(guild.id);
    const valores = {};
    for (const k of chaves) { const c = CAMPOS.get(k); valores[k] = valorAtual(c.tabela ? proprias[c.secao] : novo, c); }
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

  // números ao vivo + o que aconteceu por último (a Mesa pergunta a cada poucos segundos)
  async pulso(client, { guild: gid, usuario }) {
    const guild = await exigirAdmin(client, gid, usuario);
    const [r, f] = await Promise.all([resumo(guild), feed(guild)]);
    return { ...r, feed: f };
  },

  // publica (ou republica no lugar do antigo) o painel público de um módulo
  async publicar(client, { guild: gid, usuario, modulo, canal, substituir }) {
    const guild = await exigirAdmin(client, gid, usuario);
    const s = PUBLICAVEIS.get(String(modulo));
    if (!s) throw new Recusa('invalido', 'Esse módulo não tem painel público.');
    const cfg = await cfgRepo.obter(guild.id);
    if (s.premium && !(await cfgRepo.premium(cfg))) throw new Recusa('invalido', `${s.titulo} é do Premium.`);
    const antigo = painelPublicado(s, cfg, guild);
    const alvo = canal || antigo?.canal;
    const ch = ID.test(String(alvo)) ? guild.channels.cache.get(String(alvo)) : null;
    if (!ch || !TIPOS_TEXTO.has(ch.type)) throw new Recusa('invalido', 'Escolha um canal de texto.');
    const meus = ch.permissionsFor(guild.members.me);
    const falta = [[P.ViewChannel, 'Ver canal'], [P.SendMessages, 'Enviar mensagens'], [P.EmbedLinks, 'Inserir links']].filter(([b]) => !meus?.has(b)).map(([, n]) => n);
    if (falta.length) throw new Recusa('invalido', `O KodaFive não consegue publicar em #${ch.name}. Falta: ${falta.join(', ')}.`);
    const m = await require(`../modules/${s.publicar}`).publicarEm(guild, ch.id);
    if (!m) throw new Recusa('invalido', `O Discord recusou a mensagem em #${ch.name}. Confira as permissões do canal.`);
    if (substituir && antigo && antigo.msg !== m.id) {
      const velho = guild.channels.cache.get(antigo.canal);
      velho?.messages?.delete?.(antigo.msg).catch(() => {});
    }
    cfgRepo.auditar(guild.id, usuario, 'site.publicar', `${s.id} #${ch.name}`);
    return { canal: ch.id, canalNome: ch.name, msg: m.id, url: `https://discord.com/channels/${guild.id}/${ch.id}/${m.id}` };
  },

  async lista(client, { guild: gid, usuario, nome }) {
    const guild = await exigirAdmin(client, gid, usuario);
    const L = LISTAS[nome];
    if (!L) throw new Recusa('invalido', 'Lista desconhecida.');
    return { itens: await L.ler(guild.id), limite: L.limite };
  },

  async listaSalvar(client, { guild: gid, usuario, nome, item, removerId }) {
    const guild = await exigirAdmin(client, gid, usuario);
    const L = LISTAS[nome];
    if (!L) throw new Recusa('invalido', 'Lista desconhecida.');
    if (L.premium && !(await cfgRepo.premium(await cfgRepo.obter(guild.id)))) throw new Recusa('invalido', 'Isso é do Premium.');
    if (removerId != null) {
      const id = num(removerId, 2_147_483_647);
      if (!id) throw new Recusa('invalido', 'Item inválido.');
      await L.remover(guild, id);
    } else {
      if (!item || typeof item !== 'object') throw new Recusa('invalido', 'Nada para gravar.');
      const atuais = await L.ler(guild.id);
      if (atuais.length >= L.limite) throw new Recusa('invalido', `Limite de ${L.limite} itens atingido.`);
      await L.criar(guild, item);
    }
    try { L.depois?.(guild); } catch {}
    cfgRepo.auditar(guild.id, usuario, 'site.lista', `${nome}:${removerId != null ? 'remover' : 'criar'}`);
    return { itens: await L.ler(guild.id), limite: L.limite };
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

module.exports = { iniciar, parar, OPS, SECOES, LISTAS, Recusa };
