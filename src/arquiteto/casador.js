// Casador: descobre quais canais e cargos que já existem correspondem aos da planta.
// Ordem de confiança: 1) id já salvo na configuração do bot; 2) nome igual; 3) sinônimo; 4) nome que contém o termo.
// Cada item existente casa com no máximo um item da planta. Na dúvida, não casa (melhor criar do que estragar).

const VERSALETE = 'ᴀʙᴄᴅᴇꜰɢʜɪᴊᴋʟᴍɴᴏᴘǫʀꜱᴛᴜᴠᴡxʏᴢ';
const VOLTA = new Map([...VERSALETE].map((c, i) => [c, String.fromCharCode(97 + i)]));

// "📦┃𝗺𝗲𝘁𝗮𝘀-𝗱𝗲-𝗳𝗮𝗿𝗺" -> "metas de farm"
function normalizar(s) {
  let t = String(s || '').normalize('NFKC');
  t = [...t].map(c => VOLTA.get(c) || c).join('');
  t = t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  return t.replace(/[^a-z0-9]+/g, ' ').trim();
}
const tokens = (s) => normalizar(s).split(' ').filter(t => t.length > 1 || /\d/.test(t));

// nota de 0 a 100 entre um nome existente e os termos de um item da planta
function nota(existente, termos) {
  const n = normalizar(existente);
  if (!n) return 0;
  const tk = new Set(tokens(existente));
  let melhor = 0;
  for (const [i, termo] of termos.entries()) {
    const t = normalizar(termo);
    if (!t) continue;
    const peso = i === 0 ? 0 : 5; // o nome principal vale um pouco mais que os sinônimos
    if (n === t) melhor = Math.max(melhor, 100 - peso);
    else {
      const tt = t.split(' ');
      if (tt.every(x => tk.has(x))) melhor = Math.max(melhor, 80 - peso - Math.min(20, (tk.size - tt.length) * 5));
      else if (t.length >= 4 && n.includes(t)) melhor = Math.max(melhor, 60 - peso);
    }
  }
  return melhor;
}

const MINIMO = 55;
const mesmaFamilia = (a, b) => (a === 'voz' || a === 'palco') === (b === 'voz' || b === 'palco');

// Casa a planta com a foto. cfg = configuração atual do bot (para o passo 1). Devolve Maps chave -> id existente.
function casar(planta, foto, cfg = {}) {
  const canais = [...foto.soltos, ...foto.categorias.flatMap(c => c.canais)].filter(c => c.tipo !== 'categoria');
  const usados = new Set();
  const canalPor = new Map();
  const cargoPor = new Map();
  const catPor = new Map();
  const itensCanal = planta.categorias.flatMap(cat => cat.canais.map(c => ({ ...c, cat: cat.chave })));

  // 1) pela configuração do bot
  for (const c of itensCanal) {
    const col = c.liga && !c.liga.includes(':') ? c.liga : null;
    const id = col ? cfg[col] : null;
    const ex = id && canais.find(x => x.id === id);
    if (ex && !usados.has(ex.id) && mesmaFamilia(ex.tipo, c.tipo)) { canalPor.set(c.chave, ex.id); usados.add(ex.id); }
  }
  // 2-4) por nome: todas as combinações com nota, das melhores para as piores
  const pares = [];
  for (const c of itensCanal) {
    if (canalPor.has(c.chave)) continue;
    const termos = [c.base, ...(c.sinonimos || [])];
    for (const ex of canais) {
      if (usados.has(ex.id) || !mesmaFamilia(ex.tipo, c.tipo)) continue;
      const n = nota(ex.nome, termos);
      if (n >= MINIMO) pares.push([n, c.chave, ex.id]);
    }
  }
  pares.sort((a, b) => b[0] - a[0]);
  for (const [, chave, id] of pares) {
    if (canalPor.has(chave) || usados.has(id)) continue;
    canalPor.set(chave, id); usados.add(id);
  }

  // categorias: pelo nome, ou pela categoria onde está a maioria dos canais casados
  const catUsadas = new Set();
  for (const cat of planta.categorias) {
    const termos = [cat.base, ...(SIN_CAT[cat.chave] || [])];
    let melhor = null;
    for (const ex of foto.categorias) {
      if (catUsadas.has(ex.id)) continue;
      const n = nota(ex.nome, termos);
      if (n >= MINIMO && (!melhor || n > melhor[0])) melhor = [n, ex.id];
    }
    if (!melhor) {
      const votos = new Map();
      for (const c of cat.canais) {
        const ex = canais.find(x => x.id === canalPor.get(c.chave));
        if (ex?.pai && !catUsadas.has(ex.pai)) votos.set(ex.pai, (votos.get(ex.pai) || 0) + 1);
      }
      const [id, v] = [...votos.entries()].sort((a, b) => b[1] - a[1])[0] || [];
      if (id && v >= 2) melhor = [50, id];
    }
    if (melhor) { catPor.set(cat.chave, melhor[1]); catUsadas.add(melhor[1]); }
  }

  // cargos: pela configuração do bot, depois pelo nome
  const cargosUsados = new Set();
  const livres = foto.cargos.filter(r => !r.gerenciado);
  for (const r of planta.cargos) {
    const id = r.liga ? cfg[r.liga] : null;
    if (id && livres.some(x => x.id === id) && !cargosUsados.has(id)) { cargoPor.set(r.chave, id); cargosUsados.add(id); }
  }
  const paresCargo = [];
  for (const r of planta.cargos) {
    if (cargoPor.has(r.chave)) continue;
    const termos = [r.base, ...(SIN_CARGO[r.chave] || [])];
    for (const ex of livres) {
      if (cargosUsados.has(ex.id)) continue;
      const n = nota(ex.nome, termos);
      if (n >= 75) paresCargo.push([n, r.chave, ex.id]); // cargo exige nome bem parecido (dá poder a gente)
    }
  }
  paresCargo.sort((a, b) => b[0] - a[0]);
  for (const [, chave, id] of paresCargo) {
    if (cargoPor.has(chave) || cargosUsados.has(id)) continue;
    cargoPor.set(chave, id); cargosUsados.add(id);
  }

  return { canal: canalPor, cargo: cargoPor, categoria: catPor };
}

const SIN_CAT = {
  inicio: ['informacoes', 'info', 'bem vindo', 'boas vindas', 'start', 'principal', 'avisos'],
  recrutamento: ['alistamento', 'recrutar', 'set', 'entrada'],
  faccao: ['familia', 'faccao', 'membros', 'geral', 'organizacao', 'org'],
  lideranca: ['staff', 'cupula', 'conselho', 'diretoria', 'comando', 'administracao', 'adm', 'gerencia'],
};
const SIN_CARGO = {
  lideranca: ['lider', 'lideres', 'staff', 'cupula', 'conselho', 'diretoria', 'comando'],
  membro: ['membros', 'membro', 'familia', 'integrante'],
  recrutador: ['recrutadores', 'recrutamento', 'rh'],
  suspenso: ['suspensos', 'suspensao', 'punido', 'castigo'],
};

module.exports = { casar, normalizar, nota, MINIMO };
