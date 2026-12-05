// Changelog em imagem: uma versão por imagem, em alta definição.
// Layout pensado em 800 px de largura e desenhado em 2x (1600 px): dentro do Discord a letra fica
// legível sem abrir a imagem, e ao abrir em tela cheia continua nítida.
const fs = require('fs');
const path = require('path');
const { pecas } = require('./cartao');
const paineis = require('./paineis');
const T = require('./theme');

const { rgba, fonte, espacado, retangulo, fundo, ASSETS } = pecas;

const ESCALA = 2;
const W = 800;
const P = 40;
const ROXO = '#8B5CF6';
const TIPOS = {
  novo: { rotulo: 'NOVO', plural: 'NOVOS', titulo: 'Novidades', cor: '#22C55E' },
  melhoria: { rotulo: 'MELHORIA', plural: 'MELHORIAS', titulo: 'Melhorias', cor: '#60A5FA' },
  correcao: { rotulo: 'CORREÇÃO', plural: 'CORREÇÕES', titulo: 'Correções', cor: '#FBBF24' },
};
const ORDEM = ['novo', 'melhoria', 'correcao'];
const OURO = '#FACC15';

const MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
function dataLonga(iso) {
  const [a, m, d] = String(iso).split('-').map(Number);
  return a && m && d ? `${d} de ${MESES[m - 1]} de ${a}` : String(iso || '');
}

// quebra o texto em linhas que cabem em `largura` (com a fonte já definida em x)
function quebrar(x, texto, largura) {
  const linhas = [];
  let atual = '';
  for (const palavra of String(texto).split(/\s+/).filter(Boolean)) {
    const tenta = atual ? `${atual} ${palavra}` : palavra;
    if (x.measureText(tenta).width <= largura || !atual) atual = tenta;
    else { linhas.push(atual); atual = palavra; }
  }
  if (atual) linhas.push(atual);
  return linhas;
}

// ícones dos módulos (assets/emoji/<modulo>.png), carregados uma vez
const icones = new Map();
async function icone(modulo) {
  if (!modulo) return null;
  if (icones.has(modulo)) return icones.get(modulo);
  const arq = path.join(ASSETS, 'emoji', `${modulo}.png`);
  const img = fs.existsSync(arq) ? await pecas.motor().loadImage(arq).catch(() => null) : null;
  icones.set(modulo, img);
  return img;
}

// Medidas de tudo antes de desenhar (a altura da imagem depende do tamanho dos textos)
const M = {
  topo: 40, icone: 22, txt: 19, lh: 26, cardPad: 16, cardGap: 10, secaoGap: 26, secaoTitulo: 44,
};

function montar(x, v) {
  const larguraTexto = W - P * 2 - 32 - 54; // card - padding - ícone
  fonte(x, 21, 'KF Texto');
  const resumo = v.resumo ? quebrar(x, v.resumo, W - P * 2) : [];
  const secoes = [];
  for (const tipo of ORDEM) {
    const itens = (v.itens || []).filter(i => (TIPOS[i.tipo] ? i.tipo : 'melhoria') === tipo);
    if (!itens.length) continue;
    secoes.push({
      tipo,
      itens: itens.map(i => {
        fonte(x, M.txt, 'KF Texto');
        const reserva = i.premium ? 92 : 0;
        const linhas = quebrar(x, i.texto, larguraTexto - reserva);
        return { ...i, linhas, alt: Math.max(56, linhas.length * M.lh + M.cardPad * 2 - 4) };
      }),
    });
  }
  let h = 290 + resumo.length * 29; // cabeçalho
  for (const s of secoes) h += M.secaoTitulo + s.itens.reduce((a, i) => a + i.alt + M.cardGap, 0) + M.secaoGap;
  h += 70; // rodapé
  return { resumo, secoes, H: Math.ceil(h) };
}

function selo(x, texto, px, py, cor, { preenchido = false, tam = 13 } = {}) {
  fonte(x, tam, 'KF Cond'); espacado(x, '', 1.6);
  const w = x.measureText(texto).width + 18;
  retangulo(x, px, py, w, tam + 11, (tam + 11) / 2);
  x.fillStyle = preenchido ? cor : rgba(cor, 0.16); x.fill();
  if (!preenchido) { x.lineWidth = 1; x.strokeStyle = rgba(cor, 0.45); x.stroke(); }
  x.fillStyle = preenchido ? '#0b0618' : cor;
  x.textBaseline = 'middle'; x.fillText(texto, px + 9, py + (tam + 11) / 2 + 0.5); x.textBaseline = 'alphabetic';
  espacado(x, '', 0);
  return w;
}

async function desenhar(v, { pagina = 1, total = 1, atual = false } = {}) {
  const C = pecas.motor();
  const medidor = C.createCanvas(10, 10).getContext('2d');
  const L = montar(medidor, v);
  const H = L.H;
  const c = C.createCanvas(W * ESCALA, H * ESCALA);
  const x = c.getContext('2d');
  x.scale(ESCALA, ESCALA);
  fundo(x, W, H, ROXO, 4242);

  // ---------------------------------------------------------- cabeçalho
  const logoArq = path.join(ASSETS, 'logo', 'kodafive-icone.png');
  const logo = fs.existsSync(logoArq) ? await C.loadImage(logoArq).catch(() => null) : null;
  let y = M.topo;
  if (logo) {
    x.save(); retangulo(x, P, y, 44, 44, 12); x.clip(); x.drawImage(logo, P, y, 44, 44); x.restore();
  }
  const kx = logo ? P + 58 : P;
  fonte(x, 15, 'KF Cond'); espacado(x, '', 3.2); x.fillStyle = rgba('#FFFFFF', 0.6);
  x.fillText('KODAFIVE • NOTAS DA ATUALIZAÇÃO', kx, y + 19);
  espacado(x, '', 0);
  fonte(x, 17, 'KF Texto'); x.fillStyle = rgba('#FFFFFF', 0.85);
  x.fillText(dataLonga(v.data), kx, y + 40);
  if (atual) selo(x, 'VERSÃO ATUAL', W - P - 112, y + 8, '#22C55E', { preenchido: true, tam: 12 });

  y += 128;
  // versão grande com brilho
  fonte(x, 92, 'KF Display');
  x.save(); x.shadowColor = rgba(ROXO, 0.75); x.shadowBlur = 34;
  const gv = x.createLinearGradient(P, y - 80, P + 360, y);
  gv.addColorStop(0, '#FFFFFF'); gv.addColorStop(1, '#C4B5FD');
  x.fillStyle = gv; x.fillText(`v${v.versao}`, P, y);
  x.restore();
  y += 46;
  fonte(x, 36, 'KF Display'); espacado(x, '', 0.5); x.fillStyle = '#FFFFFF';
  x.fillText(String(v.titulo || '').toUpperCase(), P, y);
  espacado(x, '', 0);
  y += 14;
  fonte(x, 21, 'KF Texto'); x.fillStyle = rgba('#FFFFFF', 0.78);
  for (const l of L.resumo) { y += 29; x.fillText(l, P, y); }
  y += 22;
  // contagem por tipo
  let cx = P;
  for (const s of L.secoes) cx += selo(x, `${s.itens.length} ${s.itens.length > 1 ? TIPOS[s.tipo].plural : TIPOS[s.tipo].rotulo}`, cx, y, TIPOS[s.tipo].cor, { tam: 13 }) + 8;
  y += 44;
  const linha = x.createLinearGradient(P, 0, W - P, 0);
  linha.addColorStop(0, rgba(ROXO, 0.9)); linha.addColorStop(1, rgba(ROXO, 0));
  x.fillStyle = linha; x.fillRect(P, y, W - P * 2, 2);
  y += 30;

  // ---------------------------------------------------------- seções
  for (const s of L.secoes) {
    const t = TIPOS[s.tipo];
    x.beginPath(); x.arc(P + 6, y + 6, 6, 0, Math.PI * 2); x.fillStyle = t.cor; x.fill();
    x.save(); x.shadowColor = t.cor; x.shadowBlur = 12; x.fill(); x.restore();
    fonte(x, 22, 'KF Display'); espacado(x, '', 2); x.fillStyle = '#FFFFFF';
    x.fillText(t.titulo.toUpperCase(), P + 22, y + 14);
    espacado(x, '', 0);
    y += M.secaoTitulo - 10;
    for (const it of s.itens) {
      // card de vidro com faixa da cor do tipo
      retangulo(x, P, y, W - P * 2, it.alt, 14);
      const g = x.createLinearGradient(P, y, W - P, y);
      g.addColorStop(0, 'rgba(255,255,255,0.085)'); g.addColorStop(1, 'rgba(255,255,255,0.035)');
      x.fillStyle = g; x.fill();
      x.lineWidth = 1; x.strokeStyle = 'rgba(255,255,255,0.09)'; x.stroke();
      x.fillStyle = t.cor; retangulo(x, P, y + 12, 4, it.alt - 24, 2); x.fill();
      // ícone do módulo
      const img = await icone(it.modulo);
      const iy = y + it.alt / 2 - 17;
      retangulo(x, P + 18, iy, 34, 34, 9); x.fillStyle = rgba(t.cor, 0.14); x.fill();
      if (img) x.drawImage(img, P + 23, iy + 5, 24, 24);
      else if (T.MODULOS[it.modulo]?.e && require('./plantaImg').familias().includes('KF Emoji')) {
        // sem PNG próprio: desenha o emoji da área (fonte colorida)
        x.font = '20px "KF Emoji"'; x.fillStyle = '#FFFFFF'; x.textAlign = 'center'; x.textBaseline = 'middle';
        x.fillText(T.MODULOS[it.modulo].e, P + 35, iy + 18);
        x.textAlign = 'left'; x.textBaseline = 'alphabetic';
      } else { x.beginPath(); x.arc(P + 35, iy + 17, 5, 0, Math.PI * 2); x.fillStyle = t.cor; x.fill(); }
      // texto
      fonte(x, M.txt, 'KF Texto'); x.fillStyle = 'rgba(255,255,255,0.93)';
      const tx = P + 66;
      let ty = y + it.alt / 2 - (it.linhas.length * M.lh) / 2 + M.lh - 7;
      for (const l of it.linhas) { x.fillText(l, tx, ty); ty += M.lh; }
      if (it.premium) selo(x, 'PREMIUM', W - P - 92, y + it.alt / 2 - 12, OURO, { tam: 12 });
      y += it.alt + M.cardGap;
    }
    y += M.secaoGap - M.cardGap;
  }

  // ---------------------------------------------------------- rodapé
  const fy = H - 30;
  fonte(x, 15, 'KF Texto'); x.fillStyle = rgba('#FFFFFF', 0.55);
  x.fillText(total > 1 ? `Atualização ${pagina} de ${total} • /novidades` : '/novidades', P, fy);
  fonte(x, 22, 'KF Display'); x.textAlign = 'right'; espacado(x, '', 3);
  x.fillStyle = 'rgba(255,255,255,0.55)'; x.fillText('FIVE', W - P, fy);
  const wf = x.measureText('FIVE').width; x.fillStyle = ROXO; x.fillText('KODA', W - P - wf - 10, fy);
  espacado(x, '', 0); x.textAlign = 'left';

  const buf = await c.encode('jpeg', 93);
  try { c.width = 1; c.height = 1; } catch { /* economia de memória */ }
  return buf;
}

// As versões não mudam depois de publicadas: cada imagem é desenhada uma vez e fica guardada.
const prontas = new Map();
async function gerar(v, opcoes = {}) {
  const chave = `nov:${v.versao}:${opcoes.pagina}/${opcoes.total}:${opcoes.atual ? 1 : 0}:${JSON.stringify(v).length}`;
  if (prontas.has(chave)) return prontas.get(chave);
  const buf = await paineis.desenhar(chave, () => desenhar(v, opcoes), { urgente: true });
  if (buf) {
    prontas.set(chave, buf);
    while (prontas.size > 12) prontas.delete(prontas.keys().next().value);
  }
  return buf;
}

module.exports = { gerar, desenhar, TIPOS, dataLonga };
