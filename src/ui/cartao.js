// Cards do Boletim em imagem: feed 1080x1350 e story 1080x1920, desenhados no servidor.
// O motor (@napi-rs/canvas) só carrega na primeira geração: quem não usa não gasta memória.
// A cor de destaque vem do ícone do servidor (cada facção ganha um card com a própria identidade).
const path = require('path');
const fs = require('fs');

const ASSETS = path.join(__dirname, '..', '..', 'assets');
const ROXO = '#8B5CF6';
let C = null;

function motor() {
  if (C) return C;
  C = require('@napi-rs/canvas');
  const fonte = (arq, nome) => C.GlobalFonts.registerFromPath(path.join(ASSETS, 'fonts', arq), nome);
  fonte('BarlowCondensed_800ExtraBold.ttf', 'KF Display');
  fonte('BarlowCondensed_700Bold.ttf', 'KF Cond');
  fonte('BarlowCondensed_600SemiBold.ttf', 'KF Cond Semi');
  fonte('Barlow_500Medium.ttf', 'KF Texto');
  fonte('Barlow_700Bold.ttf', 'KF Texto Bold');
  return C;
}

// ---------------------------------------------------------------- utilidades
// Só baixa do CDN do Discord (ícones e avatares): nada de endereço arbitrário
const CDN = /^https:\/\/(cdn\.discordapp\.com|media\.discordapp\.net)\//;

async function baixarImagem(url) {
  if (!url || !CDN.test(url)) return null;
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(5000) });
    if (!r.ok) return null;
    return await motor().loadImage(Buffer.from(await r.arrayBuffer()));
  } catch { return null; }
}

function hsl2hex(h, s, l) {
  const k = (n) => (n + h / 30) % 12, a = s * Math.min(l, 1 - l);
  const f = (n) => Math.round(255 * (l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1))))).toString(16).padStart(2, '0');
  return `#${f(0)}${f(8)}${f(4)}`;
}

// Cor dominante "viva" do ícone (ignora cinzas e pretos); normaliza para ficar bonita no fundo escuro
function corDominante(img) {
  if (!img) return null;
  const c = motor().createCanvas(32, 32), x = c.getContext('2d');
  x.drawImage(img, 0, 0, 32, 32);
  const d = x.getImageData(0, 0, 32, 32).data;
  const baldes = new Map();
  for (let i = 0; i < d.length; i += 4) {
    if (d[i + 3] < 128) continue;
    const r = d[i] / 255, g = d[i + 1] / 255, b = d[i + 2] / 255;
    const max = Math.max(r, g, b), min = Math.min(r, g, b), dl = max - min;
    const s = max ? dl / max : 0;
    if (s < 0.25 || max < 0.2) continue;
    let h = !dl ? 0 : max === r ? ((g - b) / dl) % 6 : max === g ? (b - r) / dl + 2 : (r - g) / dl + 4;
    h = Math.round((h * 60 + 360) % 360 / 20); // 18 faixas de matiz
    const peso = s * s * max;
    baldes.set(h, (baldes.get(h) || 0) + peso);
  }
  const top = [...baldes.entries()].sort((a, b) => b[1] - a[1])[0];
  if (!top || top[1] < 2) return null;
  return hsl2hex((top[0] * 20) % 360, 0.78, 0.62);
}

const rgba = (hex, a) => {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${a})`;
};

// Remove o que a fonte não desenha (emoji, alfabetos não latinos) para não sair "quadradinho"
function limpo(s, reserva = 'Membro') {
  const t = String(s || '').normalize('NFC').replace(/[^ -ɏ‐-‧]/g, '').replace(/\s+/g, ' ').trim();
  return t || reserva;
}

function fonte(x, tam, familia) { x.font = `${tam}px "${familia}"`; }

function caber(x, texto, larguraMax, tam, familia, minimo = 28) {
  let t = tam;
  fonte(x, t, familia);
  while (x.measureText(texto).width > larguraMax && t > minimo) { t -= 2; fonte(x, t, familia); }
  if (x.measureText(texto).width <= larguraMax) return texto;
  let s = texto;
  while (s.length > 1 && x.measureText(`${s}…`).width > larguraMax) s = s.slice(0, -1);
  return `${s.trimEnd()}…`;
}

function espacado(x, texto, px) { if ('letterSpacing' in x) x.letterSpacing = `${px}px`; return texto; }

function retangulo(x, rx, ry, w, h, r) {
  x.beginPath();
  x.moveTo(rx + r, ry);
  x.arcTo(rx + w, ry, rx + w, ry + h, r);
  x.arcTo(rx + w, ry + h, rx, ry + h, r);
  x.arcTo(rx, ry + h, rx, ry, r);
  x.arcTo(rx, ry, rx + w, ry, r);
  x.closePath();
}

function painelVidro(x, rx, ry, w, h, cor) {
  retangulo(x, rx, ry, w, h, 28);
  const g = x.createLinearGradient(rx, ry, rx, ry + h);
  g.addColorStop(0, 'rgba(255,255,255,0.075)');
  g.addColorStop(1, 'rgba(255,255,255,0.03)');
  x.fillStyle = g; x.fill();
  x.lineWidth = 2; x.strokeStyle = 'rgba(255,255,255,0.09)'; x.stroke();
  if (cor) { x.fillStyle = cor; retangulo(x, rx, ry + 26, 6, h - 52, 3); x.fill(); }
}

function avatar(x, img, cx, cy, r, cor, iniciais = '?') {
  x.save();
  x.shadowColor = rgba(cor, 0.6); x.shadowBlur = r * 0.35;
  x.beginPath(); x.arc(cx, cy, r + 6, 0, Math.PI * 2); x.fillStyle = cor; x.fill();
  x.restore();
  x.save();
  x.beginPath(); x.arc(cx, cy, r, 0, Math.PI * 2); x.closePath(); x.clip();
  if (img) x.drawImage(img, cx - r, cy - r, r * 2, r * 2);
  else {
    x.fillStyle = '#1d1233'; x.fillRect(cx - r, cy - r, r * 2, r * 2);
    fonte(x, r, 'KF Display'); x.fillStyle = '#fff'; x.textAlign = 'center'; x.textBaseline = 'middle';
    x.fillText(iniciais.slice(0, 2).toUpperCase(), cx, cy + r * 0.04);
    x.textAlign = 'left'; x.textBaseline = 'alphabetic';
  }
  x.restore();
}

// gerador com semente: o skyline de cada facção sai sempre igual
function rng(seed) { let s = seed % 2147483647 || 7; return () => { s = (s * 16807) % 2147483647; return (s - 1) / 2147483646; }; }

function fundo(x, W, H, cor, semente) {
  const g = x.createLinearGradient(0, 0, W * 0.4, H);
  g.addColorStop(0, '#160b2e'); g.addColorStop(0.55, '#0b0618'); g.addColorStop(1, '#05030b');
  x.fillStyle = g; x.fillRect(0, 0, W, H);
  const brilho = (gx, gy, raio, a) => {
    const r = x.createRadialGradient(gx, gy, 0, gx, gy, raio);
    r.addColorStop(0, rgba(cor, a)); r.addColorStop(1, rgba(cor, 0));
    x.fillStyle = r; x.fillRect(0, 0, W, H);
  };
  brilho(W * 0.92, H * 0.05, W * 0.85, 0.30);
  brilho(W * 0.05, H * 0.75, W * 0.7, 0.12);
  // grade hexagonal discreta
  x.save(); x.strokeStyle = 'rgba(255,255,255,0.045)'; x.lineWidth = 1.2;
  const a = 34, hh = a * Math.sqrt(3);
  for (let row = 0, y0 = 0; y0 < H * 0.55; row++, y0 = row * hh / 2) {
    for (let col = 0; col * a * 3 < W + a * 3; col++) {
      const cx = col * a * 3 + (row % 2 ? a * 1.5 : 0), cy = y0;
      x.beginPath();
      for (let k = 0; k < 6; k++) { const ang = Math.PI / 3 * k; x[k ? 'lineTo' : 'moveTo'](cx + a * Math.cos(ang), cy + a * Math.sin(ang)); }
      x.closePath(); x.stroke();
    }
  }
  x.restore();
  // skyline com janelas acesas
  const r = rng(semente), base = H, alt = H * 0.2;
  let bx = -10;
  while (bx < W) {
    const bw = 40 + r() * 90, bh = alt * (0.3 + r() * 0.7);
    x.fillStyle = '#06030d'; x.fillRect(bx, base - bh, bw, bh);
    for (let wy = base - bh + 14; wy < base - 10; wy += 17) for (let wx = bx + 9; wx < bx + bw - 10; wx += 14) {
      if (r() > 0.84) { x.fillStyle = r() > 0.7 ? rgba(cor, 0.5) : 'rgba(245,212,138,0.35)'; x.fillRect(wx, wy, 5, 8); }
    }
    bx += bw + 3 + r() * 8;
  }
  const sombra = x.createLinearGradient(0, H - alt * 1.3, 0, H);
  sombra.addColorStop(0, 'rgba(5,3,11,0)'); sombra.addColorStop(1, 'rgba(5,3,11,0.85)');
  x.fillStyle = sombra; x.fillRect(0, H - alt * 1.3, W, alt * 1.3);
}

const corNota = (n) => (n >= 80 ? '#22C55E' : n >= 55 ? '#EAB308' : n >= 30 ? '#F97316' : '#EF4444');

function medidor(x, cx, cy, r, nota, resumo, larguraResumo) {
  const ini = Math.PI * 0.75, fim = Math.PI * 2.25, cor = corNota(nota);
  x.lineCap = 'round'; x.lineWidth = r * 0.17;
  x.beginPath(); x.arc(cx, cy, r, ini, fim); x.strokeStyle = 'rgba(255,255,255,0.08)'; x.stroke();
  x.save(); x.shadowColor = cor; x.shadowBlur = r * 0.18;
  x.beginPath(); x.arc(cx, cy, r, ini, ini + (fim - ini) * Math.max(0.005, Math.min(1, nota / 100))); x.strokeStyle = cor; x.stroke();
  x.restore();
  x.lineCap = 'butt';
  x.textAlign = 'center'; x.fillStyle = '#fff';
  fonte(x, r * 0.78, 'KF Display'); x.fillText(String(nota), cx, cy + r * 0.2);
  fonte(x, r * 0.17, 'KF Cond Semi'); x.fillStyle = 'rgba(255,255,255,0.55)';
  x.fillText(espacado(x, 'ÍNDICE DE SAÚDE', 3), cx, cy + r * 0.52); espacado(x, '', 0);
  fonte(x, r * 0.15, 'KF Texto'); x.fillStyle = 'rgba(255,255,255,0.78)';
  quebrar(x, resumo, cx, cy + r + r * 0.2, larguraResumo, r * 0.19, 2);
  x.textAlign = 'left';
}

function quebrar(x, texto, cx, y, w, lh, maxLinhas) {
  const palavras = String(texto).split(' ');
  const linhas = [];
  let atual = '';
  for (const p of palavras) {
    const t = atual ? `${atual} ${p}` : p;
    if (x.measureText(t).width > w && atual) { linhas.push(atual); atual = p; } else atual = t;
  }
  if (atual) linhas.push(atual);
  linhas.slice(0, maxLinhas).forEach((l, i) => x.fillText(l, cx, y + i * lh));
}

function seta(x, px, py, tam, sobe, cor) {
  x.beginPath();
  if (sobe) { x.moveTo(px, py); x.lineTo(px + tam, py); x.lineTo(px + tam / 2, py - tam * 0.85); }
  else { x.moveTo(px, py - tam * 0.85); x.lineTo(px + tam, py - tam * 0.85); x.lineTo(px + tam / 2, py); }
  x.closePath(); x.fillStyle = cor; x.fill();
}

function bloco(x, bx, by, w, h, rotulo, valor, delta, cor) {
  painelVidro(x, bx, by, w, h);
  fonte(x, 25, 'KF Cond Semi'); x.fillStyle = rgba(cor, 0.95);
  x.fillText(espacado(x, rotulo, 2.5), bx + 30, by + 50); espacado(x, '', 0);
  x.fillStyle = '#fff';
  const v = caber(x, valor, w - 60, Math.min(92, h * 0.42), 'KF Display', 40);
  x.fillText(v, bx + 28, by + h * 0.7);
  if (delta != null && Number.isFinite(delta)) {
    const sobe = delta >= 0, c = sobe ? '#4ADE80' : '#F87171';
    seta(x, bx + 30, by + h - 26, 18, sobe, c);
    const pct = `${sobe ? '+' : ''}${Math.round(delta)}%`;
    fonte(x, 25, 'KF Texto Bold'); x.fillStyle = c;
    x.fillText(pct, bx + 56, by + h - 26);
    const px = bx + 56 + x.measureText(pct).width + 12;
    fonte(x, 22, 'KF Texto'); x.fillStyle = 'rgba(255,255,255,0.45)';
    const extra = x.measureText('vs semana anterior').width <= bx + w - 24 - px ? 'vs semana anterior' : 'vs anterior';
    if (x.measureText(extra).width <= bx + w - 24 - px) x.fillText(extra, px, by + h - 26);
  }
}

function estrela(x, cx, cy, r, cor) {
  x.beginPath();
  for (let i = 0; i < 10; i++) {
    const a = -Math.PI / 2 + i * Math.PI / 5, rr = i % 2 ? r * 0.45 : r;
    x[i ? 'lineTo' : 'moveTo'](cx + rr * Math.cos(a), cy + rr * Math.sin(a));
  }
  x.closePath(); x.fillStyle = cor; x.fill();
}

function destaque(x, bx, by, w, h, d, img, cor) {
  painelVidro(x, bx, by, w, h, cor);
  const r = Math.min(h * 0.36, 100), ax = bx + 50 + r, ay = by + h / 2;
  if (!d) {
    fonte(x, 34, 'KF Cond Semi'); x.fillStyle = 'rgba(255,255,255,0.6)';
    x.fillText('Sem ponto registrado nesta semana', bx + 50, ay + 12);
    return;
  }
  avatar(x, img, ax, ay, r, cor, d.nome);
  x.save(); x.shadowColor = 'rgba(250,204,21,0.8)'; x.shadowBlur = 18;
  x.beginPath(); x.arc(ax + r * 0.72, ay - r * 0.72, r * 0.3, 0, Math.PI * 2); x.fillStyle = '#FACC15'; x.fill(); x.restore();
  estrela(x, ax + r * 0.72, ay - r * 0.74, r * 0.19, '#3b2600');
  const tx = ax + r + 44, tw = bx + w - tx - 36;
  fonte(x, 26, 'KF Cond Semi'); x.fillStyle = '#FACC15';
  x.fillText(espacado(x, 'DESTAQUE DA SEMANA', 3), tx, ay - r * 0.42); espacado(x, '', 0);
  x.fillStyle = '#fff';
  x.fillText(caber(x, d.nome, tw, Math.min(78, h * 0.3), 'KF Display', 36), tx, ay + r * 0.22);
  fonte(x, 32, 'KF Texto'); x.fillStyle = 'rgba(255,255,255,0.78)';
  x.fillText(caber(x, d.texto, tw, 32, 'KF Texto', 22), tx, ay + r * 0.72);
}

function ranking(x, bx, by, w, h, titulo, itens, imgs, cor) {
  painelVidro(x, bx, by, w, h);
  fonte(x, 25, 'KF Cond Semi'); x.fillStyle = rgba(cor, 0.95);
  x.fillText(espacado(x, titulo, 2.5), bx + 30, by + 46); espacado(x, '', 0);
  if (!itens.length) {
    fonte(x, 28, 'KF Texto'); x.fillStyle = 'rgba(255,255,255,0.55)';
    x.fillText('Ninguém pontuou nesta semana', bx + 30, by + 100);
    return;
  }
  const medalhas = ['#FACC15', '#CBD5E1', '#D97706'];
  const top = by + 66, lh = (h - 80) / 3;
  itens.slice(0, 3).forEach((it, i) => {
    const cy = top + lh * i + lh / 2, rr = Math.min(26, lh * 0.36);
    x.beginPath(); x.arc(bx + 30 + rr, cy, rr, 0, Math.PI * 2); x.fillStyle = medalhas[i]; x.fill();
    fonte(x, rr * 1.15, 'KF Display'); x.fillStyle = '#1a1205'; x.textAlign = 'center';
    x.fillText(String(i + 1), bx + 30 + rr, cy + rr * 0.42); x.textAlign = 'left';
    const ar = Math.min(30, lh * 0.4);
    avatar(x, imgs[i], bx + 30 + rr * 2 + 26 + ar, cy, ar, medalhas[i], it.nome);
    const nx = bx + 30 + rr * 2 + 26 + ar * 2 + 24;
    fonte(x, 30, 'KF Texto Bold');
    const val = it.valor;
    const vw = x.measureText(val).width;
    x.fillStyle = '#fff';
    x.fillText(caber(x, it.nome, bx + w - 40 - vw - 30 - nx, 34, 'KF Texto Bold', 22), nx, cy + 11);
    fonte(x, 30, 'KF Texto Bold'); x.fillStyle = rgba(cor, 1); x.textAlign = 'right';
    x.fillText(val, bx + w - 34, cy + 11); x.textAlign = 'left';
  });
}

function rodape(x, W, H, logo, P) {
  const y = H - 46;
  if (logo) x.drawImage(logo, P, y - 34, 42, 42);
  fonte(x, 30, 'KF Display'); x.fillStyle = '#fff';
  x.fillText(espacado(x, 'KODA', 2), P + 54, y - 2);
  const kw = x.measureText('KODA').width + 8;
  x.fillStyle = '#A78BFA'; x.fillText('FIVE', P + 54 + kw, y - 2); espacado(x, '', 0);
  fonte(x, 22, 'KF Texto'); x.fillStyle = 'rgba(255,255,255,0.45)'; x.textAlign = 'right';
  x.fillText('Boletim automático • gestão de facção', W - P, y - 4); x.textAlign = 'left';
}

function cabecalho(x, { W, P, icone, nome, periodo, cor, centro }) {
  if (centro) {
    const r = 92, cy = 110 + r;
    avatar(x, icone, W / 2, cy, r, cor, nome);
    x.textAlign = 'center';
    fonte(x, 28, 'KF Cond Semi'); x.fillStyle = rgba(cor, 1);
    x.fillText(espacado(x, `BOLETIM SEMANAL  •  ${periodo}`, 4), W / 2, cy + r + 60); espacado(x, '', 0);
    x.fillStyle = '#fff';
    x.fillText(caber(x, nome.toUpperCase(), W - P * 2, 104, 'KF Display', 54), W / 2, cy + r + 154);
    x.textAlign = 'left';
    return cy + r + 186;
  }
  const r = 70, cx = P + r, cy = 76 + r;
  avatar(x, icone, cx, cy, r, cor, nome);
  const tx = cx + r + 40;
  fonte(x, 26, 'KF Cond Semi'); x.fillStyle = rgba(cor, 1);
  x.fillText(espacado(x, `BOLETIM SEMANAL  •  ${periodo}`, 4), tx, cy - 26); espacado(x, '', 0);
  x.fillStyle = '#fff';
  x.fillText(caber(x, nome.toUpperCase(), W - tx - P, 96, 'KF Display', 48), tx, cy + 56);
  return cy + r + 36;
}

// ---------------------------------------------------------------- montagem
// d = { nome, iconeUrl, periodo, nota, resumo, horas: { texto, delta }, farm: { texto, delta }, ativos, novos,
//       destaque: { nome, texto, avatarUrl } | null, top: { titulo, itens: [{ nome, valor, avatarUrl }] }, semente }
async function gerar(d) {
  const M = motor();
  const [icone, destaqueImg, logo, ...tops] = await Promise.all([
    baixarImagem(d.iconeUrl),
    baixarImagem(d.destaque?.avatarUrl),
    fs.promises.readFile(path.join(ASSETS, 'logo', 'kodafive-icone.png')).then(b => M.loadImage(b)).catch(() => null),
    ...d.top.itens.slice(0, 3).map(i => baixarImagem(i.avatarUrl)),
  ]);
  const cor = corDominante(icone) || ROXO;
  const nome = limpo(d.nome, 'Facção');
  const dest = d.destaque ? { ...d.destaque, nome: limpo(d.destaque.nome) } : null;
  const itens = d.top.itens.map(i => ({ ...i, nome: limpo(i.nome) }));

  const desenhar = async (W, H, story) => {
    const c = M.createCanvas(W, H), x = c.getContext('2d');
    const P = story ? 80 : 72;
    fundo(x, W, H, cor, d.semente);
    let y = cabecalho(x, { W, P, icone, nome, periodo: d.periodo, cor, centro: story });
    if (story) {
      const r = 140;
      medidor(x, W / 2, y + 30 + r, r, d.nota, d.resumo, W - P * 2);
      y += 30 + r * 2 + 100;
      const bw = (W - P * 2 - 24) / 2, bh = 160;
      bloco(x, P, y, bw, bh, 'HORAS DE SERVIÇO', d.horas.texto, d.horas.delta, cor);
      bloco(x, P + bw + 24, y, bw, bh, 'FARM ENTREGUE', d.farm.texto, d.farm.delta, cor);
      bloco(x, P, y + bh + 24, bw, bh, 'MEMBROS ATIVOS', String(d.ativos), null, cor);
      bloco(x, P + bw + 24, y + bh + 24, bw, bh, 'NOVOS MEMBROS', `+${d.novos}`, null, cor);
      y += bh * 2 + 24 + 28;
      destaque(x, P, y, W - P * 2, 230, dest, destaqueImg, cor);
      y += 230 + 26;
      ranking(x, P, y, W - P * 2, H - 100 - y, d.top.titulo, itens, tops, cor);
    } else {
      const gw = 400, gh = 430;
      painelVidro(x, P, y, gw, gh);
      medidor(x, P + gw / 2, y + 190, 132, d.nota, d.resumo, gw - 60);
      const bx = P + gw + 24, bw = (W - P - bx - 20) / 2, bh = (gh - 20) / 2;
      bloco(x, bx, y, bw, bh, 'HORAS', d.horas.texto, d.horas.delta, cor);
      bloco(x, bx + bw + 20, y, bw, bh, 'FARM', d.farm.texto, d.farm.delta, cor);
      bloco(x, bx, y + bh + 20, bw, bh, 'ATIVOS', String(d.ativos), null, cor);
      bloco(x, bx + bw + 20, y + bh + 20, bw, bh, 'NOVOS', `+${d.novos}`, null, cor);
      y += gh + 26;
      destaque(x, P, y, W - P * 2, 250, dest, destaqueImg, cor);
      y += 250 + 26;
      ranking(x, P, y, W - P * 2, H - 104 - y, d.top.titulo, itens, tops, cor);
    }
    rodape(x, W, H, logo, P);
    const buf = await c.encode('png');
    try { c.width = 1; c.height = 1; } catch { /* só economia de memória */ }
    return buf;
  };
  const [feed, story] = await Promise.all([desenhar(1080, 1350, false), desenhar(1080, 1920, true)]);
  return { feed, story, cor };
}

// Peças reaproveitadas pelos painéis em imagem (src/ui/paineis.js)
const pecas = { motor, baixarImagem, rgba, limpo, fonte, caber, espacado, retangulo, painelVidro, avatar, fundo, ASSETS };

module.exports = { gerar, corDominante, limpo, pecas };
