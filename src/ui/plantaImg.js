// Prévia do Arquiteto em imagem: a barra lateral do Discord como vai ficar + cargos + o que o bot já liga.
// Desenha os nomes de verdade (emoji e letras especiais), então precisa das fontes extras:
//   assets/fonts/extra/NotoColorEmoji.ttf, NotoSansMath-Regular.ttf, NotoSansSymbols2-Regular.ttf
// Sem elas (e fora do Windows), cai para a fonte normal e a prévia ainda sai, só sem os glifos especiais.
const fs = require('fs');
const path = require('path');
const { pecas } = require('./cartao');
const paineis = require('./paineis');

const { rgba, fonte, caber, espacado, retangulo, fundo, ASSETS } = pecas;
let extras = null;

// registra uma vez as fontes que desenham emoji, símbolos e letras matemáticas
function familias() {
  if (extras) return extras;
  const C = pecas.motor();
  const tenta = (nome, caminhos) => {
    for (const p of caminhos) {
      try { if (fs.existsSync(p) && C.GlobalFonts.registerFromPath(p, nome)) return nome; } catch { /* segue */ }
    }
    return null;
  };
  const extra = (a) => path.join(ASSETS, 'fonts', 'extra', a);
  const win = (a) => path.join(process.env.WINDIR || 'C:\\Windows', 'Fonts', a);
  extras = [
    tenta('KF Emoji', [extra('NotoColorEmoji.ttf'), win('seguiemj.ttf')]),
    tenta('KF Simbolos', [extra('NotoSansSymbols2-Regular.ttf'), win('seguisym.ttf')]),
    tenta('KF Math', [extra('NotoSansMath-Regular.ttf'), win('cambria.ttc')]),
    tenta('KF Cjk', [extra('NotoSansCJK-Regular.ttc')]),
  ].filter(Boolean);
  return extras;
}
// "28px "KF Texto", "KF Emoji", ..." : o desenho troca de fonte letra por letra quando a primeira não tem o glifo
function rica(x, tam, base) {
  x.font = `${tam}px ${[base, ...familias()].map(f => `"${f}"`).join(', ')}`;
}
function cortar(x, texto, w) {
  if (x.measureText(texto).width <= w) return texto;
  const letras = [...texto];
  while (letras.length > 1 && x.measureText(`${letras.join('')}…`).width > w) letras.pop();
  return `${letras.join('')}…`;
}

const COR_ESTADO = { novo: '#22C55E', muda: '#FACC15', mantem: '#94A3B8', sai: '#F87171' };
const ROTULO_ESTADO = { novo: 'NOVO', muda: 'MUDA', mantem: 'MANTÉM', sai: 'ARQUIVO' };
const hex = (n) => `#${Number(n || 0).toString(16).padStart(6, '0')}`;

function selo(x, est, px, py, align = 'right') {
  const t = ROTULO_ESTADO[est]; if (!t) return;
  fonte(x, 17, 'KF Cond Semi'); espacado(x, '', 1.5);
  const w = x.measureText(t).width + 20;
  const sx = align === 'right' ? px - w : px;
  retangulo(x, sx, py - 17, w, 24, 7); x.fillStyle = rgba(COR_ESTADO[est], 0.16); x.fill();
  x.fillStyle = COR_ESTADO[est]; x.fillText(t, sx + 10, py + 1);
  espacado(x, '', 0);
}

function vidro(x, rx, ry, w, h, r = 22) {
  retangulo(x, rx, ry, w, h, r);
  const g = x.createLinearGradient(rx, ry, rx, ry + h);
  g.addColorStop(0, 'rgba(255,255,255,0.07)'); g.addColorStop(1, 'rgba(255,255,255,0.025)');
  x.fillStyle = g; x.fill(); x.lineWidth = 2; x.strokeStyle = 'rgba(255,255,255,0.10)'; x.stroke();
}

function kicker(x, t, px, py, cor, tam = 22) {
  fonte(x, tam, 'KF Cond Semi'); espacado(x, '', Math.round(tam * 0.18)); x.fillStyle = cor; x.fillText(t, px, py); espacado(x, '', 0);
}

// d = { kicker, titulo, cor, semente, categorias: [{ nome, estado, canais: [{ nome, tipo, estado }] }],
//       cargos: [{ nome, cor, estado, nota }], ligados: [string], resumo: string, arquivo: number }
async function desenhar(d) {
  const W = 1600, P = 56, LH = 46, CAT = 58;
  const linhasLado = d.categorias.reduce((s, c) => s + 1 + c.canais.length, 0);
  const altLado = d.categorias.length * (CAT - LH) + linhasLado * LH + (d.arquivo ? CAT + LH : 0) + 48;
  const altDir = 70 + d.cargos.length * 44 + 40 + (d.ligados.length ? 80 + d.ligados.length * 40 : 0) + 40;
  const H = Math.max(760, 230 + Math.max(altLado, altDir) + 70);
  const cor = d.cor || '#8B5CF6';
  const C = pecas.motor();
  const c = C.createCanvas(W, H), x = c.getContext('2d');
  fundo(x, W, H, cor, d.semente || 7);

  // cabeçalho
  kicker(x, String(d.kicker || 'PRÉVIA').toUpperCase(), P, 86, cor, 24);
  x.fillStyle = '#fff';
  x.fillText(caber(x, String(d.titulo || 'Sua facção').toUpperCase(), 980, 82, 'KF Display', 40), P, 168);
  let lx = W - P;
  for (const est of ['mantem', 'muda', 'novo']) {
    fonte(x, 19, 'KF Cond Semi'); espacado(x, '', 1.5);
    const t = ROTULO_ESTADO[est] === 'MUDA' ? 'MUDA' : ROTULO_ESTADO[est];
    const w = x.measureText(t).width;
    x.fillStyle = 'rgba(255,255,255,0.65)'; x.fillText(t, lx - w, 160);
    retangulo(x, lx - w - 26, 145, 16, 16, 5); x.fillStyle = COR_ESTADO[est]; x.fill();
    lx -= w + 52; espacado(x, '', 0);
  }
  if (d.resumo) { fonte(x, 24, 'KF Texto'); x.fillStyle = 'rgba(255,255,255,0.7)'; x.textAlign = 'right'; x.fillText(d.resumo, W - P, 106); x.textAlign = 'left'; }

  // coluna esquerda: barra lateral do Discord
  const ex = P, ey = 210, ew = 820;
  vidro(x, ex, ey, ew, altLado + 10, 24);
  let y = ey + 22;
  const linhaCanal = (ch) => {
    const est = ch.estado || 'mantem';
    if (est !== 'mantem') { retangulo(x, ex + 16, y + 4, ew - 32, LH - 8, 10); x.fillStyle = rgba(COR_ESTADO[est], est === 'novo' ? 0.13 : 0.11); x.fill(); }
    x.fillStyle = 'rgba(255,255,255,0.38)';
    if (ch.tipo === 'voz' || ch.tipo === 'anuncio') { rica(x, 20, 'KF Texto'); x.fillText(ch.tipo === 'voz' ? '🔊' : '📣', ex + 30, y + 31); }
    else { fonte(x, 28, 'KF Cond Semi'); x.fillText('#', ex + 34, y + 33); }
    rica(x, 27, 'KF Texto Bold');
    x.fillStyle = est === 'novo' ? '#BBF7D0' : est === 'muda' ? '#FEF08A' : est === 'sai' ? 'rgba(252,165,165,0.8)' : 'rgba(255,255,255,0.78)';
    x.fillText(cortar(x, ch.nome, ew - 240), ex + 66, y + 33);
    if (est !== 'mantem') selo(x, est, ex + ew - 30, y + 29);
    y += LH;
  };
  for (const cat of d.categorias) {
    y += CAT - LH;
    rica(x, 22, 'KF Cond Semi'); espacado(x, '', 1.2);
    x.fillStyle = cat.estado === 'novo' ? '#86EFAC' : cat.estado === 'muda' ? '#FDE047' : 'rgba(255,255,255,0.55)';
    x.fillText(cortar(x, `⌄  ${cat.nome}`, ew - 200), ex + 26, y + 28); espacado(x, '', 0);
    if (cat.estado && cat.estado !== 'mantem') selo(x, cat.estado, ex + ew - 30, y + 26);
    y += LH;
    for (const ch of cat.canais) linhaCanal(ch);
  }
  if (d.arquivo) {
    y += CAT - LH;
    rica(x, 22, 'KF Cond Semi'); x.fillStyle = 'rgba(252,165,165,0.85)'; x.fillText(`⌄  🗄️ ARQUIVO (ESCONDIDO)`, ex + 26, y + 28); y += LH;
    fonte(x, 24, 'KF Texto'); x.fillStyle = 'rgba(255,255,255,0.6)';
    x.fillText(`${d.arquivo} ${d.arquivo === 1 ? 'canal antigo guardado' : 'canais antigos guardados'} aqui, sem apagar nada`, ex + 66, y + 30);
  }

  // coluna direita: cargos e o que já fica ligado
  const dx = ex + ew + 32, dw = W - P - dx;
  let dy = ey;
  const altCargos = 70 + d.cargos.length * 44;
  vidro(x, dx, dy, dw, altCargos, 24);
  kicker(x, 'CARGOS', dx + 28, dy + 46, rgba('#FFFFFF', 0.55), 20);
  let cy = dy + 82;
  for (const r of d.cargos) {
    x.beginPath(); x.arc(dx + 38, cy - 8, 9, 0, Math.PI * 2); x.fillStyle = r.cor ? hex(r.cor) : '#99AAB5'; x.fill();
    rica(x, 25, 'KF Cond'); x.fillStyle = r.cor ? hex(r.cor) : '#DBDEE1';
    x.fillText(cortar(x, r.nome, dw - 200), dx + 60, cy);
    if (r.estado && r.estado !== 'mantem') selo(x, r.estado, dx + dw - 24, cy - 3);
    else if (r.nota) { fonte(x, 17, 'KF Cond Semi'); x.fillStyle = 'rgba(255,255,255,0.45)'; x.textAlign = 'right'; x.fillText(r.nota, dx + dw - 24, cy - 2); x.textAlign = 'left'; }
    cy += 44;
  }
  dy += altCargos + 24;
  if (d.ligados.length) {
    const alt = 70 + d.ligados.length * 40;
    vidro(x, dx, dy, dw, alt, 24);
    kicker(x, 'O BOT JÁ SAI CONFIGURADO', dx + 28, dy + 46, cor, 20);
    let ly = dy + 84;
    for (const l of d.ligados) {
      rica(x, 23, 'KF Texto'); x.fillStyle = '#4ADE80'; x.fillText('✓', dx + 28, ly);
      x.fillStyle = 'rgba(255,255,255,0.85)'; x.fillText(cortar(x, l, dw - 90), dx + 58, ly); ly += 40;
    }
  }

  fonte(x, 26, 'KF Display'); x.textAlign = 'right';
  x.fillStyle = 'rgba(255,255,255,0.5)'; espacado(x, '', 3); x.fillText('FIVE', W - P, H - 30);
  const wf = x.measureText('FIVE').width; x.fillStyle = cor; x.fillText('KODA', W - P - wf - 12, H - 30); espacado(x, '', 0);
  x.textAlign = 'left';
  const buf = await c.encode('jpeg', 88);
  try { c.width = 1; c.height = 1; } catch { /* economia de memória */ }
  return buf;
}

// Na fila global de desenhos (nunca rejeita: Buffer ou null)
const gerar = (chave, d) => paineis.desenhar(chave, () => desenhar(d), { urgente: true });

module.exports = { gerar, desenhar, familias };
