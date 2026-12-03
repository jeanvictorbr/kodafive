// Design system do KodaFive em Components V2 (JSON puro: leve e rápido).
const T = require('./theme');

const FLAG_V2 = 1 << 15;      // IsComponentsV2
const FLAG_EFEMERO = 1 << 6;  // Ephemeral

const ESTILO = { primario: 1, secundario: 2, sucesso: 3, perigo: 4, link: 5 };

// ---------- blocos ----------
const texto = (content) => ({ type: 10, content: String(content).slice(0, 4000) });
const sep = (grande = false, linha = true) => ({ type: 14, divider: linha, spacing: grande ? 2 : 1 });
const thumb = (url, descricao) => ({ type: 11, media: { url }, ...(descricao ? { description: descricao } : {}) });
const galeria = (...urls) => ({ type: 12, items: urls.filter(Boolean).slice(0, 10).map(u => (typeof u === 'string' ? { media: { url: u } } : u)) });
const secao = (conteudo, acessorio) => ({
  type: 9,
  components: (Array.isArray(conteudo) ? conteudo : [conteudo]).slice(0, 3).map(c => (typeof c === 'string' ? texto(c) : c)),
  accessory: acessorio,
});
const linha = (...comps) => ({ type: 1, components: comps.flat().filter(Boolean).slice(0, 5) });

function botao({ id, rotulo, estilo = 'secundario', emoji, desativado = false, url }) {
  const b = { type: 2, style: url ? 5 : (ESTILO[estilo] ?? estilo) };
  if (url) b.url = url; else b.custom_id = id;
  if (rotulo) b.label = String(rotulo).slice(0, 80);
  if (emoji) b.emoji = typeof emoji === 'string' ? (T.eb(emoji) || { name: emoji }) : emoji;
  if (desativado) b.disabled = true;
  return b;
}

function menu({ id, placeholder, opcoes, min = 1, max = 1, desativado = false }) {
  const ops = opcoes.slice(0, 25).map(o => ({
    label: String(o.rotulo ?? o.label).slice(0, 100),
    value: String(o.valor ?? o.value).slice(0, 100),
    ...(o.descricao ? { description: String(o.descricao).slice(0, 100) } : {}),
    ...(o.emoji ? { emoji: typeof o.emoji === 'string' ? (T.eb(o.emoji) || { name: o.emoji }) : o.emoji } : {}),
    ...(o.padrao ? { default: true } : {}),
  }));
  return { type: 3, custom_id: id, placeholder, options: ops.length ? ops : [{ label: 'Nada por aqui', value: '_vazio' }],
    min_values: Math.min(min, ops.length || 1), max_values: Math.min(max, ops.length || 1), disabled: desativado || !ops.length };
}
const menuUsuario = ({ id, placeholder = 'Escolha um membro', min = 1, max = 1, padrao = [] }) =>
  ({ type: 5, custom_id: id, placeholder, min_values: min, max_values: max, ...(padrao.length ? { default_values: padrao.map(i => ({ id: i, type: 'user' })) } : {}) });
const menuCargo = ({ id, placeholder = 'Escolha um cargo', min = 1, max = 1, padrao = [] }) =>
  ({ type: 6, custom_id: id, placeholder, min_values: min, max_values: max, ...(padrao.filter(Boolean).length ? { default_values: padrao.filter(Boolean).map(i => ({ id: i, type: 'role' })) } : {}) });
const menuCanal = ({ id, placeholder = 'Escolha um canal', tipos = [0, 5], min = 1, max = 1, padrao = [] }) =>
  ({ type: 8, custom_id: id, placeholder, channel_types: tipos, min_values: min, max_values: max, ...(padrao.filter(Boolean).length ? { default_values: padrao.filter(Boolean).map(i => ({ id: i, type: 'channel' })) } : {}) });

// ---------- container (o "cartão" de cada painel) ----------
function painel(modulo, itens, { cor } = {}) {
  return { type: 17, accent_color: cor ?? T.MODULOS[modulo]?.cor ?? T.MARCA.cor, components: itens.flat().filter(Boolean) };
}

// Cabeçalho padrão: banner do módulo + título + subtítulo
function cabecalho(modulo, titulo, sub, { banner = true, imagem } = {}) {
  const itens = [];
  if (banner) itens.push(galeria(imagem || T.banner(modulo)));
  itens.push(texto(`# ${T.e(modulo)} ${titulo}${sub ? `\n${sub}` : ''}`));
  return itens;
}

// Rodapé discreto com a marca
const rodape = (extra) => texto(`-# ${T.MARCA.assinatura}${extra ? ` • ${extra}` : ''}`);

// Linha "rótulo: valor" com status
const campo = (rotulo, valor) => `**${rotulo}**\n${valor}`;
const status = (ok, sim = 'Configurado', nao = 'Pendente') => (ok ? `🟢 ${sim}` : `⚪ ${nao}`);
const canal = (id) => (id ? `<#${id}>` : `${T.e('dot_vermelho')} *falta escolher*`);
const cargo = (id) => (id ? `<@&${id}>` : `${T.e('dot_vermelho')} *falta escolher*`);
const membro = (id) => (id ? `<@${id}>` : '`—`');

// Barra de progresso em blocos
function barra(atual, total, tam = 12) {
  const pct = total > 0 ? Math.max(0, Math.min(1, atual / total)) : 0;
  const cheio = Math.round(pct * tam);
  return `${'▰'.repeat(cheio)}${'▱'.repeat(tam - cheio)} **${Math.round(pct * 100)}%**`;
}
// Barra em degradê feita de emojis do app (cada pedaço é um emoji quadrado). cor: v (lima), r (roxo), g (verde).
// Se os emojis ainda não subiram, cai na barra em texto: nunca quebra.
function barraViva(pct, { tam = 10, cor = 'v' } = {}) {
  const p = Math.max(0, Math.min(1, Number(pct) || 0));
  const cheio = p > 0 && p < 1 ? Math.min(tam - 1, Math.max(1, Math.round(p * tam))) : Math.round(p * tam);
  const nomes = Array.from({ length: tam }, (_, i) => `bar_${i < cheio ? cor : 'o'}${i === 0 ? 'i' : i === tam - 1 ? 'f' : 'm'}`);
  if (!nomes.every(n => T.emojisApp.has(n))) return barra(Math.round(p * 100), 100, tam);
  return `${nomes.map(n => T.e(n)).join('')} **${Math.round(p * 100)}%**`;
}
// Selo de status colorido (verde, amarelo, vermelho)
const selo = (tipo) => T.e(`dot_${tipo}`);
const num = (n) => Number(n || 0).toLocaleString('pt-BR');
const medalha = (i) => ['🥇', '🥈', '🥉'][i] || `\`${String(i + 1).padStart(2, '0')}\``;

// ---------- mensagens ----------
function msg(componentes, { efemero = false, mencoes } = {}) {
  return {
    flags: FLAG_V2 | (efemero ? FLAG_EFEMERO : 0),
    components: [].concat(componentes).filter(Boolean),
    allowed_mentions: mencoes ?? { parse: [] },
  };
}

// Aviso curto (sucesso, erro, info)
function aviso(tipo, textoAviso, { titulo } = {}) {
  const cores = { ok: 0x10B981, erro: 0xEF4444, aviso: 0xF59E0B, info: T.MARCA.cor };
  const icone = { ok: '✅', erro: '⛔', aviso: '⚠️', info: 'ℹ️' }[tipo] || '';
  const padrao = { ok: 'Tudo certo', erro: 'Não foi possível concluir', aviso: 'Atenção', info: 'Informação' }[tipo] || '';
  const cabeca = titulo || padrao;
  return msg(painel(null, [texto(`${cabeca ? `### ${icone} ${cabeca}\n` : `${icone} `}${textoAviso}`)], { cor: cores[tipo] }), { efemero: true });
}

// ---------- formulários (modais) ----------
function modal({ id, titulo, campos }) {
  return { custom_id: id, title: String(titulo).slice(0, 45), components: campos.filter(Boolean).slice(0, 5) };
}
const rotulado = (rotulo, componente, descricao) =>
  ({ type: 18, label: String(rotulo).slice(0, 45), ...(descricao ? { description: String(descricao).slice(0, 100) } : {}), component: componente });

function campoTexto({ id, rotulo, descricao, longo = false, obrigatorio = true, min, max, valor, placeholder }) {
  const c = { type: 4, custom_id: id, style: longo ? 2 : 1, required: obrigatorio };
  if (min != null) c.min_length = min;
  if (max != null) c.max_length = max;
  if (valor != null && valor !== '') c.value = String(valor).slice(0, max || 4000);
  if (placeholder) c.placeholder = String(placeholder).slice(0, 100);
  return rotulado(rotulo, c, descricao);
}
function campoLista({ id, rotulo, descricao, opcoes, obrigatorio = true, min = 1, max = 1 }) {
  const m = menu({ id, opcoes, min, max });
  delete m.placeholder; m.required = obrigatorio;
  return rotulado(rotulo, m, descricao);
}
const campoUsuario = ({ id, rotulo, descricao, obrigatorio = true }) =>
  rotulado(rotulo, { type: 5, custom_id: id, required: obrigatorio, min_values: obrigatorio ? 1 : 0, max_values: 1 }, descricao);
const campoCargo = ({ id, rotulo, descricao, obrigatorio = true }) =>
  rotulado(rotulo, { type: 6, custom_id: id, required: obrigatorio, min_values: obrigatorio ? 1 : 0, max_values: 1 }, descricao);
// tipos: 'image' | 'video' | 'audio' ou extensões com ponto ('.json'); o Discord só deixa escolher esses arquivos (confere pela extensão)
const campoArquivo = ({ id, rotulo, descricao, obrigatorio = true, max = 1, tipos }) =>
  rotulado(rotulo, { type: 19, custom_id: id, required: obrigatorio, min_values: obrigatorio ? 1 : 0, max_values: max,
    ...(tipos?.length ? { file_types: [].concat(tipos).slice(0, 10) } : {}) }, descricao);
const campoEscolha = ({ id, rotulo, descricao, opcoes, obrigatorio = true }) =>
  rotulado(rotulo, { type: 21, custom_id: id, required: obrigatorio,
    options: opcoes.slice(0, 10).map(o => ({ value: String(o.valor), label: String(o.rotulo).slice(0, 100), ...(o.descricao ? { description: o.descricao } : {}), ...(o.padrao ? { default: true } : {}) })) }, descricao);

// vários itens marcáveis (Discord, fev/2026): sem obrigatoriedade por padrão
const campoMarcar = ({ id, rotulo, descricao, opcoes, obrigatorio = false, max }) =>
  rotulado(rotulo, { type: 22, custom_id: id, required: obrigatorio, min_values: obrigatorio ? 1 : 0, max_values: Math.min(max || opcoes.length, 10),
    options: opcoes.slice(0, 10).map(o => ({ value: String(o.valor), label: String(o.rotulo).slice(0, 100), ...(o.descricao ? { description: String(o.descricao).slice(0, 100) } : {}), ...(o.padrao ? { default: true } : {}) })) }, descricao);

module.exports = {
  FLAG_V2, FLAG_EFEMERO, texto, sep, thumb, galeria, secao, linha, botao, menu, menuUsuario, menuCargo, menuCanal,
  painel, cabecalho, rodape, campo, status, canal, cargo, membro, barra, barraViva, selo, num, medalha, msg, aviso,
  modal, campoTexto, campoLista, campoUsuario, campoCargo, campoArquivo, campoEscolha, campoMarcar,
};
