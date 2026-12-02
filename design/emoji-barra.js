// Gera os emojis da barra de progresso em degradê e dos selos de status (assets/emoji/*.png).
// Uso: node design/emoji-barra.js  (o bot sobe os emojis novos sozinho na próxima largada)
const path = require('path');
const fs = require('fs');
const { createCanvas } = require('@napi-rs/canvas');

const OUT = path.join(__dirname, '..', 'assets', 'emoji');
const S = 128;
const CORES = { v: ['#D9F99D', '#65A30D'], r: ['#F0ABFC', '#7C3AED'], g: ['#6EE7B7', '#059669'] };

function forma(x, tipo) {
  const y = 30, h = 68, x0 = tipo === 'i' ? 8 : 4, x1 = tipo === 'f' ? 120 : 124;
  const rl = tipo === 'i' ? h / 2 : 12, rr = tipo === 'f' ? h / 2 : 12;
  x.beginPath();
  x.moveTo(x0 + rl, y); x.lineTo(x1 - rr, y); x.arcTo(x1, y, x1, y + rr, rr); x.lineTo(x1, y + h - rr);
  x.arcTo(x1, y + h, x1 - rr, y + h, rr); x.lineTo(x0 + rl, y + h); x.arcTo(x0, y + h, x0, y + h - rl, rl);
  x.lineTo(x0, y + rl); x.arcTo(x0, y, x0 + rl, y, rl); x.closePath();
}

function segmento(nome, tipo, cores) {
  const c = createCanvas(S, S), x = c.getContext('2d');
  forma(x, tipo);
  if (cores) {
    const g = x.createLinearGradient(0, 30, S, 98);
    g.addColorStop(0, cores[0]); g.addColorStop(1, cores[1]);
    x.fillStyle = g; x.fill();
    x.save(); x.clip();
    const brilho = x.createLinearGradient(0, 30, 0, 64);
    brilho.addColorStop(0, 'rgba(255,255,255,0.45)'); brilho.addColorStop(1, 'rgba(255,255,255,0)');
    x.fillStyle = brilho; x.fillRect(0, 30, S, 34); x.restore();
  } else {
    x.fillStyle = '#3A3C45'; x.fill();
    x.lineWidth = 3; x.strokeStyle = 'rgba(255,255,255,0.10)'; x.stroke();
  }
  fs.writeFileSync(path.join(OUT, `${nome}.png`), c.toBuffer('image/png'));
}

function selo(nome, a, b) {
  const c = createCanvas(S, S), x = c.getContext('2d');
  const r = 30, p = 14, w = S - p * 2;
  x.beginPath(); x.roundRect(p, p, w, w, r);
  const g = x.createLinearGradient(p, p, p + w, p + w);
  g.addColorStop(0, a); g.addColorStop(1, b);
  x.fillStyle = g; x.fill();
  x.beginPath(); x.arc(S / 2, S / 2, 20, 0, Math.PI * 2); x.fillStyle = '#fff'; x.fill();
  fs.writeFileSync(path.join(OUT, `${nome}.png`), c.toBuffer('image/png'));
}

for (const [k, cores] of Object.entries(CORES)) for (const t of ['i', 'm', 'f']) segmento(`bar_${k}${t}`, t, cores);
for (const t of ['i', 'm', 'f']) segmento(`bar_o${t}`, t, null);
selo('dot_verde', '#4ADE80', '#059669');
selo('dot_amarelo', '#FDE047', '#D97706');
selo('dot_vermelho', '#F87171', '#B91C1C');
console.log('emojis gerados');
