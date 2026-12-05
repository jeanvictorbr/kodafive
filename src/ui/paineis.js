// Painéis em imagem (Bate-Ponto ao vivo, cartão do /perfil, escada da Promoção).
// Feito para centenas de servidores ao mesmo tempo:
//  - fila global: no máximo 2 desenhos simultâneos, fila curta, tempo-limite por desenho;
//  - pedidos iguais em andamento são juntados (mesma chave = mesmo resultado);
//  - avatares em cache pequeno (memória controlada) e baixados só do CDN do Discord;
//  - qualquer falha devolve null: quem chama mostra a versão em texto e nada quebra.
const { pecas } = require('./cartao');
const { criarCache } = require('../core/cache');
const { log } = require('../core/log');

const L = log('paineis');
const { rgba, limpo, fonte, caber, espacado, retangulo, avatar, fundo } = pecas;

// ---------------------------------------------------------------- fila global
const FILA = { simultaneos: 2, max: 120, tempo: 12_000 };
let ativos = 0;
const fila = [];
const emAndamento = new Map();
const stats = { feitos: 0, falhas: 0, recusados: 0 };

function bombear() {
  while (ativos < FILA.simultaneos && fila.length) {
    const job = fila.shift();
    ativos++;
    let timer;
    const limite = new Promise((_, rej) => { timer = setTimeout(() => rej(new Error('tempo esgotado')), FILA.tempo); });
    Promise.race([Promise.resolve().then(job.fn), limite])
      .then((v) => { stats.feitos++; job.res(v || null); })
      .catch((e) => { stats.falhas++; L.warn(`desenho ${job.chave || ''} falhou`, e?.message || e); job.res(null); })
      .finally(() => { clearTimeout(timer); ativos--; bombear(); });
  }
}

// Desenha na fila. Nunca rejeita: devolve Buffer PNG ou null.
// urgente = tem alguém esperando a resposta (/perfil, painel aberto): passa na frente dos painéis ao vivo.
function desenhar(chave, fn, { urgente = false } = {}) {
  if (chave && emAndamento.has(chave)) return emAndamento.get(chave);
  if (fila.length >= FILA.max) { stats.recusados++; return Promise.resolve(null); }
  const p = new Promise((res) => {
    const job = { chave, fn, res };
    if (urgente) { const i = fila.findIndex(j => !j.urgente); job.urgente = true; if (i < 0) fila.push(job); else fila.splice(i, 0, job); } else fila.push(job);
    bombear();
  });
  if (chave) {
    emAndamento.set(chave, p);
    p.finally(() => emAndamento.delete(chave));
  }
  return p;
}
const estado = () => ({ ...stats, ativos, naFila: fila.length });
// Fila quase cheia: trabalhos de fundo (painel ao vivo) devem esperar um pouco em vez de desistir da imagem
const ocupado = () => fila.length >= FILA.max * 0.75;

// ---------------------------------------------------------------- avatares em cache
const avatares = criarCache({ ttl: 30 * 60_000, max: 150 });
async function img(url) {
  if (!url) return null;
  return avatares.obter(url, () => pecas.baixarImagem(url)).catch(() => null);
}
const iniciais = (n) => limpo(n, '?').split(' ').filter(Boolean).slice(0, 2).map(p => p[0]).join('') || '?';

// ---------------------------------------------------------------- peças comuns
function vidro(x, rx, ry, w, h, { r = 22, borda = 'rgba(255,255,255,0.10)', fundoCor } = {}) {
  retangulo(x, rx, ry, w, h, r);
  if (fundoCor) { x.fillStyle = fundoCor; x.fill(); }
  const g = x.createLinearGradient(rx, ry, rx, ry + h);
  g.addColorStop(0, 'rgba(255,255,255,0.07)'); g.addColorStop(1, 'rgba(255,255,255,0.025)');
  x.fillStyle = g; x.fill();
  x.lineWidth = 2; x.strokeStyle = borda; x.stroke();
}

function kicker(x, texto, px, py, cor, tam = 26, align = 'left') {
  fonte(x, tam, 'KF Cond Semi'); x.fillStyle = cor; x.textAlign = align;
  x.fillText(espacado(x, texto, Math.round(tam * 0.18)), px, py); espacado(x, '', 0);
  x.textAlign = 'left';
}

function marca(x, W, H, cor) {
  fonte(x, 26, 'KF Display'); x.textAlign = 'right';
  x.fillStyle = 'rgba(255,255,255,0.5)'; x.fillText(espacado(x, 'FIVE', 3), W - 48, H - 30);
  const w = x.measureText('FIVE').width + 12;
  x.fillStyle = cor; x.fillText('KODA', W - 48 - w, H - 30); espacado(x, '', 0);
  x.textAlign = 'left';
}

function pontoVivo(x, cx, cy, r) {
  x.save(); x.shadowColor = '#22C55E'; x.shadowBlur = 12;
  x.beginPath(); x.arc(cx, cy, r, 0, Math.PI * 2); x.fillStyle = '#22C55E'; x.fill(); x.restore();
  x.lineWidth = 5; x.strokeStyle = '#120f18'; x.stroke();
}

const horasTxt = (seg) => {
  const m = Math.max(0, Math.floor(seg / 60));
  const h = Math.floor(m / 60);
  return h ? `${h}h ${String(m % 60).padStart(2, '0')}m` : `${m}m`;
};

// Codifica e já devolve a memória da tela: sem isso, cada canvas (vários MB fora do heap do JS)
// fica esperando o coletor de lixo e o pico de RAM cresce com a quantidade de painéis.
async function entregar(c) {
  const buf = await c.encode('jpeg', 90);
  try { c.width = 1; c.height = 1; } catch { /* nada: só uma economia */ }
  return buf;
}

function tela(W, H, cor, semente) {
  const c = pecas.motor().createCanvas(W, H), x = c.getContext('2d');
  fundo(x, W, H, cor, semente || 7);
  return { c, x };
}

// ---------------------------------------------------------------- Bate-Ponto ao vivo
// d = { faccao, cor, semente, atualizado, hoje: { seg, delta }, ativos: [{ nome, avatarUrl, seg }], total, semana: [{ rotulo, seg, hoje }] }
async function ponto(d) {
  const W = 1500, H = 800, P = 56, cor = d.cor || '#10B981';
  const lista = d.ativos.slice(0, 8);
  const fotos = await Promise.all(lista.map(a => img(a.avatarUrl)));
  const { c, x } = tela(W, H, cor, d.semente);

  kicker(x, `${limpo(d.faccao, 'FACÇÃO').toUpperCase()}  •  BATE-PONTO`, P, 92, cor);
  x.fillStyle = '#fff';
  const titulo = d.total ? `${d.total} EM SERVIÇO` : 'NINGUÉM EM SERVIÇO';
  x.fillText(caber(x, titulo, W - P * 2 - 380, 96, 'KF Display', 56), P, 178);
  kicker(x, `ATUALIZADO ${d.atualizado}  •  AO VIVO`, P, 222, 'rgba(255,255,255,0.6)', 24);

  // caixa "hoje"
  const bw = 340, bx = W - P - bw;
  vidro(x, bx, 48, bw, 178);
  kicker(x, 'HOJE', bx + bw - 28, 92, cor, 22, 'right');
  fonte(x, 76, 'KF Display'); x.fillStyle = '#fff'; x.textAlign = 'right';
  x.fillText(horasTxt(d.hoje.seg), bx + bw - 28, 170);
  if (d.hoje.delta != null && Number.isFinite(d.hoje.delta)) {
    fonte(x, 24, 'KF Texto Bold'); x.fillStyle = d.hoje.delta >= 0 ? '#4ADE80' : '#F87171';
    x.fillText(`${d.hoje.delta >= 0 ? '▲' : '▼'} ${Math.abs(Math.round(d.hoje.delta))}% vs ontem`, bx + bw - 28, 206);
  }
  x.textAlign = 'left';

  // quem está em serviço
  const top = 262, alto = H - top - 84, lw = 830;
  vidro(x, P, top, lw, alto);
  if (!lista.length) {
    x.textAlign = 'center';
    fonte(x, 40, 'KF Cond'); x.fillStyle = 'rgba(255,255,255,0.8)';
    x.fillText('Ninguém em serviço agora', P + lw / 2, top + alto / 2 - 6);
    fonte(x, 26, 'KF Texto'); x.fillStyle = 'rgba(255,255,255,0.5)';
    x.fillText('Clique em "Entrar em serviço" para começar', P + lw / 2, top + alto / 2 + 38);
    x.textAlign = 'left';
  } else {
    const colW = (lw - 56) / 2, linhaH = (alto - 40) / 4;
    lista.forEach((a, i) => {
      const col = i % 2, lin = Math.floor(i / 2);
      const cx = P + 28 + col * colW + 44, cy = top + 20 + lin * linhaH + linhaH / 2;
      const ultimo = i === 7 && d.total > 8;
      if (ultimo) {
        x.beginPath(); x.arc(cx, cy, 38, 0, Math.PI * 2); x.fillStyle = rgba(cor, 0.25); x.fill();
        fonte(x, 32, 'KF Display'); x.fillStyle = '#fff'; x.textAlign = 'center'; x.fillText(`+${d.total - 7}`, cx, cy + 11); x.textAlign = 'left';
        fonte(x, 30, 'KF Cond'); x.fillStyle = 'rgba(255,255,255,0.75)'; x.fillText('EM SERVIÇO', cx + 58, cy + 10);
        return;
      }
      avatar(x, fotos[i], cx, cy, 38, cor, iniciais(a.nome));
      pontoVivo(x, cx + 28, cy + 28, 9);
      fonte(x, 32, 'KF Cond'); x.fillStyle = '#fff';
      x.fillText(caber(x, limpo(a.nome).toUpperCase(), colW - 120, 32, 'KF Cond', 22), cx + 58, cy - 2);
      fonte(x, 24, 'KF Texto Bold'); x.fillStyle = '#4ADE80';
      x.fillText(horasTxt(a.seg), cx + 58, cy + 30);
    });
  }

  // gráfico da semana
  const gx = P + lw + 26, gw = W - P - gx;
  vidro(x, gx, top, gw, alto);
  kicker(x, 'HORAS NA SEMANA', gx + 28, top + 44, cor, 22);
  const sem = d.semana.slice(-7), max = Math.max(1, ...sem.map(s => s.seg));
  const baseY = top + alto - 58, altoMax = alto - 150, bw2 = (gw - 56 - 6 * 14) / 7;
  sem.forEach((s, i) => {
    const bx2 = gx + 28 + i * (bw2 + 14), h = Math.max(6, (s.seg / max) * altoMax);
    retangulo(x, bx2, baseY - h, bw2, h, 8);
    if (s.hoje) {
      const g = x.createLinearGradient(0, baseY - h, 0, baseY);
      g.addColorStop(0, '#6EE7B7'); g.addColorStop(1, cor);
      x.save(); x.shadowColor = cor; x.shadowBlur = 18; x.fillStyle = g; x.fill(); x.restore();
      if (s.seg > 0) { fonte(x, 22, 'KF Cond'); x.fillStyle = '#fff'; x.textAlign = 'center'; x.fillText(`${Math.round(s.seg / 3600)}h`, bx2 + bw2 / 2, baseY - h - 10); }
    } else { x.fillStyle = rgba(cor, 0.32); x.fill(); }
    fonte(x, 20, 'KF Cond Semi'); x.fillStyle = s.hoje ? '#6EE7B7' : 'rgba(255,255,255,0.5)'; x.textAlign = 'center';
    x.fillText(s.rotulo, bx2 + bw2 / 2, baseY + 32); x.textAlign = 'left';
  });

  marca(x, W, H, cor);
  return entregar(c);
}

// ---------------------------------------------------------------- cartão do /perfil
// d = { nome, avatarUrl, faccao, posicao, nivel, pctNivel, patente, prox: { patente, nivel } | null,
//       stats: [{ rotulo, valor }], conquistas: [{ texto, cor }], cor, semente }
async function perfil(d) {
  const W = 1500, H = 620, P = 56, cor = d.cor || '#A855F7';
  const foto = await img(d.avatarUrl);
  const { c, x } = tela(W, H, cor, d.semente);

  // anel de nível
  const cx = P + 170, cy = H / 2 - 12, R = 150;
  x.lineCap = 'round'; x.lineWidth = 20;
  x.beginPath(); x.arc(cx, cy, R, 0, Math.PI * 2); x.strokeStyle = 'rgba(255,255,255,0.09)'; x.stroke();
  const ini = -Math.PI / 2, pct = Math.max(0.02, Math.min(1, d.pctNivel || 0));
  const g = x.createLinearGradient(cx - R, cy - R, cx + R, cy + R);
  g.addColorStop(0, '#F0ABFC'); g.addColorStop(1, cor);
  x.save(); x.shadowColor = cor; x.shadowBlur = 22;
  x.beginPath(); x.arc(cx, cy, R, ini, ini + Math.PI * 2 * pct); x.strokeStyle = g; x.stroke(); x.restore();
  x.lineCap = 'butt';
  avatar(x, foto, cx, cy, R - 34, cor, iniciais(d.nome));
  // selo do nível
  const selo = `NV ${d.nivel}`;
  fonte(x, 40, 'KF Display'); const sw = x.measureText(selo).width + 44;
  retangulo(x, cx - sw / 2, cy + R - 30, sw, 58, 29);
  x.fillStyle = g; x.fill(); x.lineWidth = 6; x.strokeStyle = '#130f1b'; x.stroke();
  x.fillStyle = '#fff'; x.textAlign = 'center'; x.fillText(selo, cx, cy + R + 14); x.textAlign = 'left';

  const tx = P + 380, tw = W - tx - P;
  kicker(x, `${limpo(d.faccao, 'FACÇÃO').toUpperCase()}${d.posicao ? `  •  #${d.posicao} DA FACÇÃO` : ''}`, tx, 118, cor, 26);
  x.fillStyle = '#fff';
  x.fillText(caber(x, limpo(d.nome).toUpperCase(), tw, 104, 'KF Display', 54), tx, 212);
  fonte(x, 50, 'KF Display'); x.fillStyle = '#F0ABFC';
  const pat = limpo(d.patente, 'Recruta').toUpperCase();
  x.fillText(pat, tx, 272);
  if (d.prox) {
    const pw = x.measureText(pat).width;
    fonte(x, 30, 'KF Cond Semi'); x.fillStyle = 'rgba(255,255,255,0.55)';
    x.fillText(caber(x, `→  ${limpo(d.prox.patente).toUpperCase()} NO NÍVEL ${d.prox.nivel}`, tw - pw - 20, 30, 'KF Cond Semi', 20), tx + pw + 18, 270);
  }

  const n = Math.min(3, d.stats.length), sg = 20, sw2 = (tw - sg * (n - 1)) / n;
  d.stats.slice(0, 3).forEach((s, i) => {
    const sx = tx + i * (sw2 + sg);
    vidro(x, sx, 304, sw2, 132, { r: 18 });
    kicker(x, s.rotulo.toUpperCase(), sx + 22, 344, 'rgba(255,255,255,0.55)', 20);
    x.fillStyle = '#fff';
    x.fillText(caber(x, String(s.valor), sw2 - 44, 66, 'KF Display', 36), sx + 22, 412);
  });

  let px = tx;
  for (const q of d.conquistas.slice(0, 3)) {
    fonte(x, 24, 'KF Cond Semi');
    const t = espacado(x, limpo(q.texto).toUpperCase(), 1);
    const w = x.measureText(t).width + 64;
    if (px + w > W - P) break;
    vidro(x, px, 462, w, 50, { r: 25 });
    x.beginPath(); x.arc(px + 26, 487, 8, 0, Math.PI * 2); x.fillStyle = q.cor; x.fill();
    x.fillStyle = q.cor; x.fillText(t, px + 44, 496); espacado(x, '', 0);
    px += w + 14;
  }

  marca(x, W, H, cor);
  return entregar(c);
}

// ---------------------------------------------------------------- escada da Promoção
// d = { faccao, prontos, quase, degraus: [{ nome, membros, prontos: [{ nome, avatarUrl }], quase: [{ nome, pct }] }], cor, semente }
async function escada(d) {
  const W = 1500, H = 860, P = 56, cor = d.cor || '#84CC16';
  const degraus = d.degraus.slice(-8);
  const fotos = await Promise.all(degraus.map(g => Promise.all(g.prontos.slice(0, 3).map(p => img(p.avatarUrl)))));
  const { c, x } = tela(W, H, cor, d.semente);

  kicker(x, `${limpo(d.faccao, 'FACÇÃO').toUpperCase()}  •  PROMOÇÃO AUTOMÁTICA`, P, 92, cor);
  x.fillStyle = '#fff';
  x.fillText(caber(x, 'A ESCADA DA FACÇÃO', W - P * 2 - 420, 86, 'KF Display', 50), P, 172);
  fonte(x, 76, 'KF Display'); x.fillStyle = '#D9F99D'; x.textAlign = 'right';
  x.fillText(d.prontos === 1 ? '1 PRONTO' : `${d.prontos} PRONTOS`, W - P, 156);
  x.textAlign = 'left';
  kicker(x, `${d.quase} QUASE LÁ  •  CONFERE ÀS 12H`, W - P, 196, 'rgba(255,255,255,0.6)', 22, 'right');

  const n = degraus.length, gap = 18, base = H - 82, minH = 150, maxH = 430;
  const w = (W - P * 2 - gap * (n - 1)) / n;
  degraus.forEach((g, i) => {
    const h = n === 1 ? maxH : minH + (maxH - minH) * (i / (n - 1));
    const sx = P + i * (w + gap), sy = base - h, topo = i === n - 1;
    vidro(x, sx, sy, w, h, { r: 18, borda: rgba(cor, 0.25 + 0.5 * (i / Math.max(1, n - 1))), fundoCor: topo ? rgba(cor, 0.12) : null });
    fonte(x, 32, 'KF Cond'); x.fillStyle = topo ? '#D9F99D' : '#fff';
    x.fillText(caber(x, limpo(g.nome, 'Cargo').toUpperCase(), w - 32, 32, 'KF Cond', 18), sx + 16, sy + 50);
    fonte(x, 21, 'KF Texto'); x.fillStyle = 'rgba(255,255,255,0.55)';
    x.fillText(caber(x, g.membros === 1 ? '1 membro' : `${g.membros} membros`, w - 32, 21, 'KF Texto', 14), sx + 16, sy + 80);
    // quem está quase lá (rodapé do degrau)
    g.quase.slice(0, 2).forEach((q, k) => {
      fonte(x, 20, 'KF Texto Bold'); x.fillStyle = '#FDE68A';
      x.fillText(caber(x, `${limpo(q.nome).split(' ')[0]} ${Math.round(q.pct * 100)}%`, w - 32, 20, 'KF Texto Bold', 14), sx + 16, base - 18 - (g.quase.length > 1 ? (1 - k) * 26 : 0));
    });
    // prontos: fotos em cima do degrau, com brilho
    g.prontos.slice(0, 3).forEach((p, k) => {
      const ax = sx + 40 + k * 46, ay = sy - 26;
      x.save(); x.shadowColor = cor; x.shadowBlur = 16;
      avatar(x, fotos[i][k], ax, ay, 27, '#BEF264', iniciais(p.nome));
      x.restore();
    });
    if (g.prontos.length > 3) {
      fonte(x, 26, 'KF Display'); x.fillStyle = '#D9F99D';
      x.fillText(`+${g.prontos.length - 3}`, sx + 40 + 3 * 46 + 2, sy - 16);
    }
    if (topo) {
      x.beginPath(); x.moveTo(sx + w - 46, base - 22); x.lineTo(sx + w - 26, base - 58); x.lineTo(sx + w - 6 - 0, base - 22); x.closePath();
      x.save(); x.shadowColor = cor; x.shadowBlur = 14; x.fillStyle = '#BEF264'; x.fill(); x.restore();
    }
  });

  marca(x, W, H, cor);
  return entregar(c);
}

// ---------------------------------------------------------------- peças do topo vivo
const path = require('path');
const icones = new Map(); // ícones dos módulos (arquivos do próprio bot): carregados uma vez
async function icone(nome) {
  if (icones.has(nome)) return icones.get(nome);
  const fs = require('fs');
  const arq = path.join(pecas.ASSETS, nome.includes('/') ? nome : path.join('emoji', `${nome}.png`));
  const im = await fs.promises.readFile(arq).then(b => pecas.motor().loadImage(b)).catch(() => null);
  if (icones.size < 80) icones.set(nome, im);
  return im;
}

const TONS = { ok: '#4ADE80', alerta: '#FACC15', ruim: '#F87171' };

function linhas(x, texto, w, max) {
  const out = [];
  let atual = '';
  for (const p of String(texto || '').split(/\s+/).filter(Boolean)) {
    const t = atual ? `${atual} ${p}` : p;
    if (x.measureText(t).width > w && atual) { out.push(atual); atual = p; } else atual = t;
    if (out.length === max) break;
  }
  if (atual && out.length < max) out.push(atual);
  if (out.length === max && x.measureText(out[max - 1]).width > w) out[max - 1] = caber(x, out[max - 1], w, parseInt(x.font, 10), x.font.split('"')[1] || 'KF Texto', 10);
  return out;
}

function medidorMini(x, cx, cy, r, nota, cor) {
  const ini = Math.PI * 0.75, fim = Math.PI * 2.25;
  const tom = nota >= 80 ? '#22C55E' : nota >= 55 ? '#EAB308' : nota >= 30 ? '#F97316' : '#EF4444';
  x.lineCap = 'round'; x.lineWidth = r * 0.16;
  x.beginPath(); x.arc(cx, cy, r, ini, fim); x.strokeStyle = 'rgba(255,255,255,0.09)'; x.stroke();
  x.save(); x.shadowColor = tom; x.shadowBlur = 16;
  x.beginPath(); x.arc(cx, cy, r, ini, ini + (fim - ini) * Math.max(0.01, Math.min(1, nota / 100))); x.strokeStyle = tom; x.stroke(); x.restore();
  x.lineCap = 'butt';
  fonte(x, r * 0.8, 'KF Display'); x.fillStyle = '#fff'; x.textAlign = 'center';
  x.fillText(String(nota), cx, cy + r * 0.26);
  kicker(x, 'SAÚDE', cx, cy + r * 0.62, rgba(cor, 1), Math.round(r * 0.17), 'center');
  x.textAlign = 'left';
}

// Barra de configuração em segmentos (o mesmo desenho dos emojis da barra viva)
function barraSegmentos(x, bx, by, w, h, feitos, total, cor) {
  const gap = 6, n = Math.max(1, total), sw = (w - gap * (n - 1)) / n;
  for (let i = 0; i < n; i++) {
    retangulo(x, bx + i * (sw + gap), by, sw, h, h / 2);
    if (i < feitos) {
      const g = x.createLinearGradient(bx, by, bx + w, by + h);
      g.addColorStop(0, '#fff'); g.addColorStop(0.15, cor); g.addColorStop(1, cor);
      x.fillStyle = g; x.fill();
    } else { x.fillStyle = 'rgba(255,255,255,0.10)'; x.fill(); }
  }
}

// ---------------------------------------------------------------- topo vivo (todos os painéis)
// d = { modulo, cor, icone?, nota?, kicker, titulo, sub, kpis: [{ rotulo, valor, tom? }], ajustes?: { feitos, total }, semente }
async function topo(d) {
  const W = 1500, H = 500, P = 56, cor = d.cor || '#7C3AED';
  const ic = d.nota == null ? await icone(d.icone || d.modulo) : null;
  const { c, x } = tela(W, H, cor, d.semente);

  // coluna esquerda: ícone (ou medidor), kicker, título, subtítulo
  const esq = 700;
  let ty = 96;
  if (d.nota != null) {
    medidorMini(x, P + 92, 152, 84, d.nota, cor);
  } else {
    vidro(x, P, 56, 168, 168, { r: 36, borda: rgba(cor, 0.45), fundoCor: rgba(cor, 0.14) });
    if (ic) { x.save(); x.shadowColor = cor; x.shadowBlur = 28; x.drawImage(ic, P + 24, 80, 120, 120); x.restore(); }
  }
  const tx = P + 210;
  kicker(x, limpo(d.kicker, 'KODAFIVE').toUpperCase(), tx, ty, cor, 24);
  x.fillStyle = '#fff';
  x.fillText(caber(x, limpo(d.titulo, 'Painel').toUpperCase(), esq - tx + 14, 84, 'KF Display', 40), tx, ty + 82);
  fonte(x, 28, 'KF Texto'); x.fillStyle = 'rgba(255,255,255,0.72)';
  linhas(x, d.sub, esq - P, 3).forEach((l, i) => x.fillText(l, P, 296 + i * 40));

  if (d.ajustes && d.ajustes.total) {
    const pronto = d.ajustes.feitos >= d.ajustes.total;
    kicker(x, pronto ? 'CONFIGURAÇÃO COMPLETA' : `CONFIGURAÇÃO ${d.ajustes.feitos}/${d.ajustes.total}`, P, H - 74, pronto ? '#4ADE80' : '#FACC15', 20);
    barraSegmentos(x, P, H - 58, Math.min(420, d.ajustes.total * 70), 14, d.ajustes.feitos, d.ajustes.total, pronto ? '#22C55E' : cor);
  }

  // coluna direita: até 4 números
  const kp = (d.kpis || []).slice(0, 4);
  if (kp.length) {
    const gx = esq + 70, gw = W - P - gx, gap = 18;
    const cols = kp.length <= 2 ? 1 : 2, rows = Math.ceil(kp.length / cols);
    const tw0 = (gw - gap * (cols - 1)) / cols, th = (H - 112 - gap * (rows - 1)) / rows;
    kp.forEach((k, i) => {
      const kx = gx + (i % cols) * (tw0 + gap), ky = 56 + Math.floor(i / cols) * (th + gap);
      const tw = kp.length === 3 && i === 2 ? gw : tw0; // com 3 números, o último ocupa a linha inteira
      vidro(x, kx, ky, tw, th, { r: 20 });
      const tom = TONS[k.tom];
      if (tom) { retangulo(x, kx, ky + 22, 5, th - 44, 3); x.fillStyle = tom; x.fill(); }
      kicker(x, limpo(k.rotulo, '').toUpperCase(), kx + 26, ky + 44, 'rgba(255,255,255,0.55)', 19);
      x.fillStyle = tom || '#fff';
      const tam = Math.min(cols === 1 ? (rows === 1 ? 170 : 92) : 76, th * 0.5);
      // número único: grande e no meio do cartão; vários: embaixo, alinhados
      const vy = rows === 1 ? ky + th / 2 + tam * 0.42 : ky + th - 26;
      x.fillText(caber(x, String(k.valor).toUpperCase(), tw - 52, tam, 'KF Display', 30), kx + 26, vy);
    });
  }

  marca(x, W, H, cor);
  return entregar(c);
}

// ---------------------------------------------------------------- vitrine do farm
// d = { faccao, individual, ciclo, reinicia, metas: [{ nome, total, meta, membros }], top: [{ nome, total, avatarUrl }], semente }
async function farm(d) {
  const W = 1500, P = 56, cor = '#F59E0B';
  const metas = d.metas.slice(0, 6);
  const linhaH = 104, topoH = 236;
  const H = Math.max(680, topoH + Math.max(1, metas.length) * linhaH + 80);
  const fotos = await Promise.all(d.top.slice(0, 3).map(t => img(t.avatarUrl)));
  const { c, x } = tela(W, H, cor, d.semente);

  kicker(x, `${limpo(d.faccao, 'FACÇÃO').toUpperCase()}  •  METAS DE FARM`, P, 92, cor);
  x.fillStyle = '#fff';
  x.fillText(caber(x, d.individual ? 'META DE CADA UM' : 'META DA FACÇÃO', 860, 92, 'KF Display', 50), P, 176);
  kicker(x, `CICLO ${limpo(d.ciclo, 'SEMANAL').toUpperCase()}  •  REINICIA ${limpo(d.reinicia, '').toUpperCase()}`, P, 214, 'rgba(255,255,255,0.6)', 22);

  // metas
  const mw = 900;
  vidro(x, P, topoH, mw, H - topoH - 64);
  if (!metas.length) {
    fonte(x, 34, 'KF Cond'); x.fillStyle = 'rgba(255,255,255,0.7)';
    x.fillText('Nenhuma meta ativa neste ciclo', P + 36, topoH + 70);
  }
  metas.forEach((m, i) => {
    const y = topoH + 30 + i * linhaH;
    fonte(x, 34, 'KF Cond'); x.fillStyle = '#fff';
    x.fillText(caber(x, limpo(m.nome, 'Item').toUpperCase(), 470, 34, 'KF Cond', 22), P + 34, y + 34);
    const pct = d.individual ? null : Math.min(1, m.total / Math.max(1, m.meta));
    fonte(x, 28, 'KF Display'); x.textAlign = 'right';
    if (d.individual) {
      x.fillStyle = '#FCD34D'; x.fillText(`${m.membros} ${m.membros === 1 ? 'MEMBRO ENTREGOU' : 'MEMBROS ENTREGARAM'}`, P + mw - 34, y + 34);
    } else {
      x.fillStyle = pct >= 1 ? '#4ADE80' : '#FCD34D';
      x.fillText(`${m.total.toLocaleString('pt-BR')} / ${m.meta.toLocaleString('pt-BR')}`, P + mw - 34, y + 34);
    }
    x.textAlign = 'left';
    const bx = P + 34, bw = mw - 68, by = y + 52;
    retangulo(x, bx, by, bw, 16, 8); x.fillStyle = 'rgba(255,255,255,0.09)'; x.fill();
    const p = d.individual ? Math.min(1, m.total / Math.max(1, m.meta * Math.max(1, m.membros))) : pct;
    if (p > 0) {
      retangulo(x, bx, by, Math.max(16, bw * p), 16, 8);
      const g = x.createLinearGradient(bx, 0, bx + bw, 0); g.addColorStop(0, '#FDE68A'); g.addColorStop(1, p >= 1 ? '#22C55E' : cor);
      x.save(); x.shadowColor = cor; x.shadowBlur = 12; x.fillStyle = g; x.fill(); x.restore();
    }
    if (d.individual) { fonte(x, 20, 'KF Texto'); x.fillStyle = 'rgba(255,255,255,0.5)'; x.fillText(`meta de ${m.meta.toLocaleString('pt-BR')} por membro • ${m.total.toLocaleString('pt-BR')} entregues no total`, bx, by + 42); }
  });

  // destaques
  const dx = P + mw + 26, dw = W - P - dx;
  vidro(x, dx, topoH, dw, H - topoH - 64);
  kicker(x, 'DESTAQUES DO CICLO', dx + 30, topoH + 48, cor, 22);
  if (!d.top.length) {
    fonte(x, 26, 'KF Texto'); x.fillStyle = 'rgba(255,255,255,0.55)';
    linhas(x, 'A primeira entrega do ciclo aparece aqui.', dw - 60, 2).forEach((l, i) => x.fillText(l, dx + 30, topoH + 100 + i * 34));
  }
  const medalhas = ['#FACC15', '#CBD5E1', '#D97706'];
  d.top.slice(0, 3).forEach((t, i) => {
    const cy = topoH + 112 + i * 98;
    avatar(x, fotos[i], dx + 72, cy, 36, medalhas[i], iniciais(t.nome));
    fonte(x, 30, 'KF Cond'); x.fillStyle = '#fff';
    x.fillText(caber(x, limpo(t.nome).toUpperCase(), dw - 160, 30, 'KF Cond', 18), dx + 126, cy - 4);
    fonte(x, 24, 'KF Texto Bold'); x.fillStyle = medalhas[i];
    x.fillText(`${t.total.toLocaleString('pt-BR')} itens`, dx + 126, cy + 28);
  });

  marca(x, W, H, cor);
  return entregar(c);
}

// ---------------------------------------------------------------- cartão de alistamento (painel público do RH)
// d = { faccao, iconeUrl, titulo, membros, rede, cor, semente }
async function alistamento(d) {
  const W = 1500, H = 640, P = 64;
  const ic = await img(d.iconeUrl);
  const cor = d.cor || require('./cartao').corDominante(ic) || '#3B82F6';
  const { c, x } = tela(W, H, cor, d.semente);
  // emblema da facção
  const cx = W - P - 170, cy = 250;
  x.save(); x.shadowColor = cor; x.shadowBlur = 60;
  x.beginPath(); x.arc(cx, cy, 150, 0, Math.PI * 2); x.fillStyle = rgba(cor, 0.25); x.fill(); x.restore();
  avatar(x, ic, cx, cy, 128, cor, iniciais(d.faccao));
  kicker(x, `${limpo(d.faccao, 'FACÇÃO').toUpperCase()}  •  RECRUTAMENTO`, P, 112, cor, 26);
  x.fillStyle = '#fff';
  const tit = limpo(d.titulo, 'Alistamento aberto').toUpperCase();
  fonte(x, 120, 'KF Display');
  const ls = linhas(x, tit, 980, 2);
  ls.forEach((l, i) => { x.fillText(caber(x, l, 980, 120, 'KF Display', 60), P, 236 + i * 112); });
  // passos
  const passos = ['PREENCHA A FICHA', 'A EQUIPE ANALISA', 'RESPOSTA NA DM'];
  const py = H - 150, pw = (W - P * 2 - 40) / 3;
  passos.forEach((p, i) => {
    const px = P + i * (pw + 20);
    vidro(x, px, py, pw, 96, { r: 20 });
    fonte(x, 54, 'KF Display'); x.fillStyle = cor; x.fillText(String(i + 1).padStart(2, '0'), px + 26, py + 68);
    fonte(x, 30, 'KF Cond'); x.fillStyle = '#fff'; x.fillText(caber(x, p, pw - 120, 30, 'KF Cond', 20), px + 104, py + 60);
  });
  if (d.rede) kicker(x, 'PROTEGIDA PELA REDE KODAFIVE', P, py - 26, '#E879F9', 20);
  marca(x, W, H, cor);
  return entregar(c);
}

// ---------------------------------------------------------------- painel do dev (ponte de comando)
// Gráfico de área: serie = [{ rotulo, v }]
function grafico(x, gx, gy, gw, gh, serie, cor) {
  const n = serie.length;
  const max = Math.max(1, ...serie.map(s => s.v));
  x.lineWidth = 2; x.strokeStyle = 'rgba(255,255,255,0.07)';
  for (let i = 0; i <= 3; i++) { const y = gy + (gh * i) / 3; x.beginPath(); x.moveTo(gx, y); x.lineTo(gx + gw, y); x.stroke(); }
  if (!n) return;
  const px = (i) => gx + (n <= 1 ? gw / 2 : (i * gw) / (n - 1));
  const py = (v) => gy + gh - (v / max) * gh;
  const area = x.createLinearGradient(0, gy, 0, gy + gh);
  area.addColorStop(0, rgba(cor, 0.38)); area.addColorStop(1, rgba(cor, 0));
  x.beginPath(); x.moveTo(px(0), gy + gh);
  serie.forEach((s, i) => x.lineTo(px(i), py(s.v)));
  x.lineTo(px(n - 1), gy + gh); x.closePath(); x.fillStyle = area; x.fill();
  x.save(); x.shadowColor = cor; x.shadowBlur = 16;
  x.beginPath(); serie.forEach((s, i) => (i ? x.lineTo(px(i), py(s.v)) : x.moveTo(px(i), py(s.v))));
  x.lineWidth = 5; x.lineJoin = 'round'; x.strokeStyle = cor; x.stroke(); x.restore();
  x.beginPath(); x.arc(px(n - 1), py(serie[n - 1].v), 9, 0, Math.PI * 2); x.fillStyle = '#fff'; x.fill();
  kicker(x, `PICO ${max.toLocaleString('pt-BR')}`, gx + gw, gy - 14, 'rgba(255,255,255,0.5)', 18, 'right');
  kicker(x, serie[0].rotulo, gx, gy + gh + 34, 'rgba(255,255,255,0.45)', 18);
  kicker(x, serie[n - 1].rotulo, gx + gw, gy + gh + 34, 'rgba(255,255,255,0.45)', 18, 'right');
}

// Barras horizontais: itens = [{ nome, v, sub? }]
function listaBarras(x, bx, by, bw, alt, itens, cor) {
  const max = Math.max(1, ...itens.map(i => i.v));
  itens.forEach((it, i) => {
    const y = by + i * alt;
    fonte(x, 26, 'KF Texto'); x.fillStyle = '#fff'; x.textAlign = 'left';
    x.fillText(caber(x, limpo(it.nome, '—'), bw * 0.6, 26, 'KF Texto', 18), bx, y + 26);
    kicker(x, `${Number(it.v).toLocaleString('pt-BR')}${it.sub ? `  •  ${it.sub}` : ''}`, bx + bw, y + 26, 'rgba(255,255,255,0.6)', 19, 'right');
    retangulo(x, bx, y + 40, bw, 10, 5); x.fillStyle = 'rgba(255,255,255,0.07)'; x.fill();
    const w = Math.max(10, (it.v / max) * bw);
    retangulo(x, bx, y + 40, w, 10, 5); x.fillStyle = i === 0 ? cor : rgba(cor, 0.65); x.fill();
  });
}

// d = { cor, semente, versao, ping, ram, noAr, alertas, kpis: [{ rotulo, valor, sub, tom }] (4), serie: [{ rotulo, v }], modulos: [{ nome, v }] }
async function bordo(d) {
  const W = 1500, H = 900, P = 56, cor = d.cor || '#7C3AED';
  const { c, x } = tela(W, H, cor, d.semente);

  kicker(x, 'KODA STUDIOS  •  PONTE DE COMANDO', P, 84, cor, 24);
  x.fillStyle = '#fff';
  x.fillText(caber(x, `KODAFIVE ${limpo(d.versao, '')}`.trim().toUpperCase(), 760, 70, 'KF Display', 40), P, 160);

  // status dos sistemas
  const sw = 560, sx = W - P - sw;
  vidro(x, sx, 44, sw, 128, { borda: rgba(d.alertas ? '#FACC15' : '#22C55E', 0.45) });
  pontoVivo(x, sx + 44, 92, 11);
  kicker(x, d.alertas ? `ONLINE  •  ${d.alertas} ${d.alertas === 1 ? 'ALERTA' : 'ALERTAS'}` : 'TODOS OS SISTEMAS ONLINE', sx + 72, 101, d.alertas ? '#FACC15' : '#4ADE80', 22);
  kicker(x, `PING ${d.ping} MS   •   RAM ${d.ram} MB   •   NO AR ${limpo(d.noAr, '—').toUpperCase()}`, sx + 32, 148, 'rgba(255,255,255,0.65)', 19);

  // 4 números grandes
  const kp = (d.kpis || []).slice(0, 4), gap = 18, ky = 204, kh = 170;
  const kw = (W - P * 2 - gap * 3) / 4;
  kp.forEach((k, i) => {
    const kx = P + i * (kw + gap);
    vidro(x, kx, ky, kw, kh, { r: 20 });
    const tom = TONS[k.tom];
    if (tom) { retangulo(x, kx, ky + 24, 5, kh - 48, 3); x.fillStyle = tom; x.fill(); }
    kicker(x, limpo(k.rotulo, '').toUpperCase(), kx + 26, ky + 44, 'rgba(255,255,255,0.55)', 19);
    x.fillStyle = tom || '#fff';
    x.fillText(caber(x, String(k.valor), kw - 52, 72, 'KF Display', 30), kx + 26, ky + 122);
    if (k.sub) { fonte(x, 22, 'KF Texto'); x.fillStyle = 'rgba(255,255,255,0.6)'; x.fillText(caber(x, limpo(k.sub, ''), kw - 52, 22, 'KF Texto', 16), kx + 26, ky + 152); }
  });

  // gráfico de uso
  const py0 = ky + kh + 28, ph = H - py0 - 84, gw = 860;
  vidro(x, P, py0, gw, ph);
  kicker(x, `INTERAÇÕES POR DIA  •  ${d.serie?.length || 0} DIAS`, P + 30, py0 + 46, cor, 21);
  grafico(x, P + 40, py0 + 96, gw - 80, ph - 170, d.serie || [], cor);

  // módulos mais usados
  const mx = P + gw + gap, mw = W - P - mx;
  vidro(x, mx, py0, mw, ph);
  kicker(x, 'MÓDULOS MAIS USADOS', mx + 30, py0 + 46, cor, 21);
  const mods = (d.modulos || []).slice(0, 6);
  if (mods.length) listaBarras(x, mx + 30, py0 + 70, mw - 60, (ph - 100) / 6, mods, cor);
  else { fonte(x, 24, 'KF Texto'); x.fillStyle = 'rgba(255,255,255,0.5)'; x.fillText('Sem uso registrado ainda.', mx + 30, py0 + 110); }

  marca(x, W, H, cor);
  return entregar(c);
}

// d = { cor, semente, kicker, titulo, itens: [{ nome, v, sub }] (até 12) }
async function ranking(d) {
  const itens = (d.itens || []).slice(0, 12);
  const W = 1500, P = 56, alt = 64, H = Math.max(420, 230 + itens.length * alt + 70), cor = d.cor || '#7C3AED';
  const { c, x } = tela(W, H, cor, d.semente);
  kicker(x, limpo(d.kicker, 'KODAFIVE').toUpperCase(), P, 84, cor, 24);
  x.fillStyle = '#fff';
  x.fillText(caber(x, limpo(d.titulo, '').toUpperCase(), W - P * 2, 60, 'KF Display', 36), P, 154);
  vidro(x, P, 190, W - P * 2, H - 190 - 70);
  if (itens.length) listaBarras(x, P + 36, 214, W - P * 2 - 72, alt, itens, cor);
  else { fonte(x, 26, 'KF Texto'); x.fillStyle = 'rgba(255,255,255,0.5)'; x.fillText('Nada registrado neste período.', P + 36, 260); }
  marca(x, W, H, cor);
  return entregar(c);
}

// API: cada função já passa pela fila e nunca rejeita
module.exports = {
  bordo: (chave, d) => desenhar(chave, () => bordo(d), { urgente: true }),
  ranking: (chave, d) => desenhar(chave, () => ranking(d), { urgente: true }),
  ponto: (chave, d, o) => desenhar(chave, () => ponto(d), o),
  perfil: (chave, d) => desenhar(chave, () => perfil(d), { urgente: true }),
  escada: (chave, d) => desenhar(chave, () => escada(d), { urgente: true }),
  topo: (chave, d) => desenhar(chave, () => topo(d), { urgente: true }),
  farm: (chave, d, o) => desenhar(chave, () => farm(d), o),
  alistamento: (chave, d) => desenhar(chave, () => alistamento(d), { urgente: true }),
  desenhar, estado, ocupado, horasTxt, FILA,
};
