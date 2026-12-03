// Estúdio de Estilo do Arquiteto: transforma "bate ponto" em "⏱️・𝗯𝗮𝘁𝗲-𝗽𝗼𝗻𝘁𝗼" conforme as escolhas.
// Tudo puro (sem Discord): a mesma função gera a prévia e o nome real, então a prévia nunca mente.

// ---------------------------------------------------------------- fontes (letras matemáticas do Unicode)
// [maiúscula A, minúscula a, dígito 0 | null] + exceções (letras que o Unicode guardou em outro lugar)
const MAT = {
  negrito: [0x1D5D4, 0x1D5EE, 0x1D7EC],
  italico: [0x1D608, 0x1D622, null],
  serifa: [0x1D400, 0x1D41A, 0x1D7CE],
  escrita: [0x1D4D0, 0x1D4EA, null],
  gotica: [0x1D56C, 0x1D586, null],
  dupla: [0x1D538, 0x1D552, 0x1D7D8, { C: 'ℂ', H: 'ℍ', N: 'ℕ', P: 'ℙ', Q: 'ℚ', R: 'ℝ', Z: 'ℤ' }],
  mono: [0x1D670, 0x1D68A, 0x1D7F6],
};
const VERSALETE = 'ᴀʙᴄᴅᴇꜰɢʜɪᴊᴋʟᴍɴᴏᴘǫʀꜱᴛᴜᴠᴡxʏᴢ';

const FONTES = {
  normal: { rotulo: 'Normal', exemplo: 'bate-ponto' },
  negrito: { rotulo: 'Negrito', exemplo: '𝗯𝗮𝘁𝗲-𝗽𝗼𝗻𝘁𝗼' },
  italico: { rotulo: 'Itálico', exemplo: '𝘣𝘢𝘵𝘦-𝘱𝘰𝘯𝘵𝘰' },
  serifa: { rotulo: 'Serifada', exemplo: '𝐛𝐚𝐭𝐞-𝐩𝐨𝐧𝐭𝐨' },
  escrita: { rotulo: 'Escrita à mão', exemplo: '𝓫𝓪𝓽𝓮-𝓹𝓸𝓷𝓽𝓸' },
  gotica: { rotulo: 'Gótica', exemplo: '𝖇𝖆𝖙𝖊-𝖕𝖔𝖓𝖙𝖔' },
  dupla: { rotulo: 'Contorno duplo', exemplo: '𝕓𝕒𝕥𝕖-𝕡𝕠𝕟𝕥𝕠' },
  mono: { rotulo: 'Máquina de escrever', exemplo: '𝚋𝚊𝚝𝚎-𝚙𝚘𝚗𝚝𝚘' },
  versalete: { rotulo: 'Versalete', exemplo: 'ʙᴀᴛᴇ-ᴘᴏɴᴛᴏ' },
};

const semAcento = (s) => String(s).normalize('NFD').replace(/[̀-ͯ]/g, '');

function aplicarFonte(txt, fonte) {
  if (!fonte || fonte === 'normal' || !FONTES[fonte]) return txt;
  const base = semAcento(txt);
  if (fonte === 'versalete') return base.replace(/[a-z]/gi, (c) => VERSALETE[c.toLowerCase().charCodeAt(0) - 97]);
  const [A, a, d0, exc = {}] = MAT[fonte];
  let out = '';
  for (const c of base) {
    const n = c.charCodeAt(0);
    if (exc[c]) out += exc[c];
    else if (n >= 65 && n <= 90) out += String.fromCodePoint(A + n - 65);
    else if (n >= 97 && n <= 122) out += String.fromCodePoint(a + n - 97);
    else if (n >= 48 && n <= 57 && d0) out += String.fromCodePoint(d0 + n - 48);
    else out += c;
  }
  return out;
}

// ---------------------------------------------------------------- peças
const SEPARADORES = {
  ponto: { rotulo: 'Ponto  ・', s: '・' },
  barra: { rotulo: 'Barra grossa  ┃', s: '┃' },
  fina: { rotulo: 'Barra fina  │', s: '│' },
  vertical: { rotulo: 'Barra larga  ︱', s: '︱' },
  aspas: { rotulo: 'Setas  »', s: '»' },
  seta: { rotulo: 'Seta  ➜', s: '➜' },
  angulo: { rotulo: 'Ângulo  ⟩', s: '⟩' },
  estrela: { rotulo: 'Estrela  ✦', s: '✦' },
  espaco: { rotulo: 'Só espaço', s: ' ' },
  nenhum: { rotulo: 'Colado (sem separador)', s: '' },
};

// como as palavras se juntam em canal de texto (o Discord troca espaço por hífen)
const JUNCOES = {
  hifen: { rotulo: 'Hífen  bate-ponto', s: '-' },
  ponto: { rotulo: 'Ponto  bate・ponto', s: '・' },
  sublinhado: { rotulo: 'Sublinhado  bate_ponto', s: '_' },
  espaco: { rotulo: 'Espaço  bate ponto (truque)', s: ' ' }, // espaço fino: o Discord mantém
};

const CAIXAS = {
  min: { rotulo: 'minúsculas' },
  titulo: { rotulo: 'Primeira Maiúscula' },
  mai: { rotulo: 'TUDO MAIÚSCULO' },
};

const MOLDURAS = {
  nenhuma: { rotulo: 'NOME', f: (t) => t },
  lenticular: { rotulo: '【 NOME 】', f: (t) => `【 ${t} 】` },
  linha: { rotulo: '─── NOME ───', f: (t) => `─── ${t} ───` },
  canto: { rotulo: '⌈ NOME ⌋', f: (t) => `⌈ ${t} ⌋` },
  nuvem: { rotulo: '꒰ NOME ꒱', f: (t) => `꒰ ${t} ꒱` },
  japonesa: { rotulo: '「 NOME 」', f: (t) => `「 ${t} 」` },
  estrela: { rotulo: '✦ NOME ✦', f: (t) => `✦ ${t} ✦` },
  seta: { rotulo: '▸ NOME', f: (t) => `▸ ${t}` },
  arco: { rotulo: '╭ NOME ╮', f: (t) => `╭ ${t} ╮` },
};

const MOLDURAS_CARGO = {
  nenhuma: { rotulo: 'Patrão', f: (t) => t },
  japonesa: { rotulo: '「 Patrão 」', f: (t) => `「 ${t} 」` },
  canto: { rotulo: '⌈ Patrão ⌋', f: (t) => `⌈ ${t} ⌋` },
  ponto: { rotulo: '• Patrão', f: (t) => `• ${t}` },
  estrela: { rotulo: '✦ Patrão', f: (t) => `✦ ${t}` },
  colchete: { rotulo: '[ Patrão ]', f: (t) => `[ ${t} ]` },
  traco: { rotulo: '— Patrão —', f: (t) => `— ${t} —` },
};

const EMOJIS = {
  colorido: { rotulo: 'Coloridos (um por canal)' },
  simbolo: { rotulo: 'Símbolos discretos ✦ ◆ ▸' },
  nenhum: { rotulo: 'Sem emoji' },
};

// paletas: cores do topo da hierarquia para baixo (o meio é interpolado)
const PALETAS = {
  neon: { rotulo: 'Neon', cores: ['#F0ABFC', '#A855F7', '#6366F1', '#22D3EE'] },
  fogo: { rotulo: 'Fogo', cores: ['#FDE047', '#F97316', '#EF4444', '#991B1B'] },
  gelo: { rotulo: 'Gelo', cores: ['#E0F2FE', '#7DD3FC', '#3B82F6', '#1E3A8A'] },
  ouro: { rotulo: 'Ouro', cores: ['#FEF3C7', '#FACC15', '#D97706', '#78350F'] },
  militar: { rotulo: 'Militar', cores: ['#D9F99D', '#84CC16', '#4D7C0F', '#365314'] },
  sangue: { rotulo: 'Sangue', cores: ['#FCA5A5', '#DC2626', '#991B1B', '#450A0A'] },
  mono: { rotulo: 'Monocromático', cores: ['#F8FAFC', '#CBD5E1', '#64748B', '#334155'] },
  arcoiris: { rotulo: 'Arco-íris', cores: ['#EF4444', '#F59E0B', '#22C55E', '#3B82F6', '#A855F7'] },
};

const ESTILOS_PRONTOS = {
  classico: { rotulo: 'Clássico', descricao: 'Emoji, ponto e nomes limpos',
    fonte: 'normal', sep: 'ponto', juntar: 'hifen', emoji: 'colorido', caixa: 'min', moldura: 'linha', cargoMoldura: 'nenhuma', cargoFonte: 'normal', paleta: 'neon', numerar: false },
  neon: { rotulo: 'Neon', descricao: 'Negrito, barra e cores vivas',
    fonte: 'negrito', sep: 'barra', juntar: 'hifen', emoji: 'colorido', caixa: 'min', moldura: 'lenticular', cargoMoldura: 'japonesa', cargoFonte: 'igual', paleta: 'neon', numerar: false },
  minimal: { rotulo: 'Minimal', descricao: 'Sem emoji, só o essencial',
    fonte: 'normal', sep: 'nenhum', juntar: 'hifen', emoji: 'nenhum', caixa: 'min', moldura: 'seta', cargoMoldura: 'nenhuma', cargoFonte: 'normal', paleta: 'mono', numerar: false },
  elegante: { rotulo: 'Elegante', descricao: 'Versalete, símbolos e dourado',
    fonte: 'versalete', sep: 'espaco', juntar: 'ponto', emoji: 'simbolo', caixa: 'min', moldura: 'nuvem', cargoMoldura: 'estrela', cargoFonte: 'igual', paleta: 'ouro', numerar: false },
  pista: { rotulo: 'Pista', descricao: 'Negrito, setas e cores quentes',
    fonte: 'negrito', sep: 'aspas', juntar: 'hifen', emoji: 'colorido', caixa: 'min', moldura: 'japonesa', cargoMoldura: 'colchete', cargoFonte: 'igual', paleta: 'fogo', numerar: false },
  militar: { rotulo: 'Militar', descricao: 'Máquina de escrever e hierarquia numerada',
    fonte: 'mono', sep: 'fina', juntar: 'sublinhado', emoji: 'nenhum', caixa: 'min', moldura: 'canto', cargoMoldura: 'nenhuma', cargoFonte: 'igual', paleta: 'militar', numerar: true },
};

const PADRAO = { preset: 'classico', emojiDepois: false, ...ESTILOS_PRONTOS.classico };

// garante um estilo válido mesmo com rascunho antigo ou adulterado
function normalizar(e = {}) {
  const ok = (v, mapa, padrao) => (Object.prototype.hasOwnProperty.call(mapa, v) ? v : padrao);
  return {
    preset: ok(e.preset, ESTILOS_PRONTOS, 'personalizado'),
    fonte: ok(e.fonte, FONTES, PADRAO.fonte),
    sep: ok(e.sep, SEPARADORES, PADRAO.sep),
    juntar: ok(e.juntar, JUNCOES, PADRAO.juntar),
    emoji: ok(e.emoji, EMOJIS, PADRAO.emoji),
    emojiDepois: !!e.emojiDepois,
    caixa: ok(e.caixa, CAIXAS, PADRAO.caixa),
    moldura: ok(e.moldura, MOLDURAS, PADRAO.moldura),
    cargoMoldura: ok(e.cargoMoldura, MOLDURAS_CARGO, PADRAO.cargoMoldura),
    cargoFonte: e.cargoFonte === 'igual' ? 'igual' : 'normal',
    paleta: Object.prototype.hasOwnProperty.call(PALETAS, e.paleta) || /^#[0-9a-f]{6}$/i.test(e.paleta || '') ? e.paleta : PADRAO.paleta,
    numerar: !!e.numerar,
  };
}

function caixa(t, modo) {
  if (modo === 'mai') return t.toLocaleUpperCase('pt-BR');
  if (modo === 'titulo') return t.toLocaleLowerCase('pt-BR').replace(/(^|\s)(\p{L})/gu, (m, a, b) => a + b.toLocaleUpperCase('pt-BR'));
  return t.toLocaleLowerCase('pt-BR');
}

// O que o Discord faz com o nome de um canal de texto: espaços viram hífen e letras A-Z comuns viram minúsculas.
function comoDiscord(nome, tipo) {
  let n = String(nome).replace(/[\u0000-\u001f]/g, '').trim();
  if (tipo === 'texto' || tipo === 'anuncio' || tipo === 'forum') {
    n = n.replace(/[A-Z]/g, (c) => c.toLowerCase()).replace(/ +/g, '-').replace(/-{2,}/g, '-');
  }
  return n.slice(0, 100) || 'canal';
}

// símbolo discreto por tipo de lugar
const SIMBOLO = { texto: '▸', anuncio: '◆', voz: '◈', forum: '◇' };

// Nome final de um canal. base = "bate ponto", emoji = "⏱️"
function nomeCanal(base, emoji, tipo, est) {
  const e = normalizar(est);
  const texto = tipo !== 'voz';
  let t = caixa(String(base).trim().replace(/\s+/g, ' '), texto && e.caixa === 'titulo' ? 'min' : e.caixa);
  if (texto) t = t.replace(/ /g, JUNCOES[e.juntar].s);
  t = aplicarFonte(t, e.fonte);
  const em = e.emoji === 'colorido' ? (emoji || '') : e.emoji === 'simbolo' ? SIMBOLO[tipo] || '▸' : '';
  const sep = SEPARADORES[e.sep].s;
  let nome = !em ? t : e.emojiDepois ? `${t}${sep || ' '}${em}` : `${em}${sep}${t}`;
  // separador "espaço" em canal de texto viraria hífen: usa espaço fino
  if (texto) nome = nome.replace(/ /g, ' ');
  return comoDiscord(nome, tipo);
}

// Nome final de uma categoria (o Discord mostra em maiúsculas na barra lateral)
function nomeCategoria(base, emoji, est) {
  const e = normalizar(est);
  let t = aplicarFonte(caixa(String(base).trim(), 'mai'), e.fonte);
  if (e.emoji === 'colorido' && emoji) t = e.emojiDepois ? `${t} ${emoji}` : `${emoji} ${t}`;
  return MOLDURAS[e.moldura].f(t).slice(0, 100);
}

// Nome final de um cargo. i = posição na hierarquia (0 = topo) ou null para cargos de acesso
function nomeCargo(base, est, i = null) {
  const e = normalizar(est);
  let t = String(base).trim().replace(/\s+/g, ' ');
  if (e.cargoFonte === 'igual') t = aplicarFonte(t, e.fonte);
  if (e.numerar && i != null) t = `${String(i + 1).padStart(2, '0')} • ${t}`;
  return MOLDURAS_CARGO[e.cargoMoldura].f(t).slice(0, 100);
}

// ---------------------------------------------------------------- cores
const hexInt = (h) => parseInt(String(h).replace('#', ''), 16);
function misturar(a, b, t) {
  const A = hexInt(a), B = hexInt(b);
  const c = (s) => Math.round(((A >> s) & 255) + (((B >> s) & 255) - ((A >> s) & 255)) * t);
  return (c(16) << 16) | (c(8) << 8) | c(0);
}
// n cores do topo para baixo, seguindo a paleta
function cores(paleta, n) {
  if (n <= 0) return [];
  if (/^#[0-9a-f]{6}$/i.test(paleta || '')) return Array(n).fill(hexInt(paleta));
  const p = (PALETAS[paleta] || PALETAS.neon).cores;
  if (n === 1) return [hexInt(p[1] || p[0])];
  return Array.from({ length: n }, (_, i) => {
    const pos = (i / (n - 1)) * (p.length - 1);
    const k = Math.min(p.length - 2, Math.floor(pos));
    return misturar(p[k], p[k + 1], pos - k);
  });
}

module.exports = {
  FONTES, SEPARADORES, JUNCOES, CAIXAS, MOLDURAS, MOLDURAS_CARGO, EMOJIS, PALETAS, ESTILOS_PRONTOS, PADRAO,
  normalizar, aplicarFonte, semAcento, comoDiscord, nomeCanal, nomeCategoria, nomeCargo, cores,
};
