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
const FILA = { simultaneos: 2, max: 40, tempo: 12_000 };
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
  return c.encode('png');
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
  return c.encode('png');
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
  return c.encode('png');
}

// API: cada função já passa pela fila e nunca rejeita
module.exports = {
  ponto: (chave, d, o) => desenhar(chave, () => ponto(d), o),
  perfil: (chave, d) => desenhar(chave, () => perfil(d), { urgente: true }),
  escada: (chave, d) => desenhar(chave, () => escada(d), { urgente: true }),
  desenhar, estado, ocupado, horasTxt, FILA,
};
