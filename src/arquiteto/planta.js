// Planta: o desenho do servidor que o Arquiteto quer construir, gerado a partir do rascunho do usuário.
// Puro (sem Discord). Mesmo rascunho = mesma planta, sempre.
const M = require('./modelos');
const E = require('./estilos');

const LIMITES = { canais: 500, porCategoria: 50, cargos: 250, nome: 100, hierarquia: 15, extras: 20 };

// ---------------------------------------------------------------- rascunho
function rascunhoPadrao(tipo = 'crime') {
  const t = M.TIPOS[tipo] || M.TIPOS.crime;
  return {
    v: 1,
    tipo: M.TIPOS[tipo] ? tipo : 'crime',
    tamanho: 'm',
    faccao: '',
    modulos: Object.entries(M.MODULOS).filter(([, m]) => m.padrao).map(([k]) => k),
    hierarquia: [...t.hierarquia],
    acesso: { ...t.acesso },
    estilo: { ...E.PADRAO },
    modo: 'reorganizar',
    vozes: null,          // null = conforme o tamanho
    renomear: {},         // chave -> nome base novo
    remover: [],          // chaves de canais tirados
    extras: [],           // [{ chave, cat, nome, tipo }]
  };
}

const limpaNome = (s, max = 60) => String(s ?? '').replace(/[\u0000-\u001f<>@#`]/g, '').replace(/\s+/g, ' ').trim().slice(0, max);

// Confere e corrige um rascunho vindo do banco (versões antigas, campos faltando, valores inválidos)
function normalizarRascunho(r = {}) {
  const base = rascunhoPadrao(r.tipo);
  const out = { ...base, ...r };
  out.tipo = M.TIPOS[out.tipo] ? out.tipo : 'crime';
  out.tamanho = M.TAMANHOS[out.tamanho] ? out.tamanho : 'm';
  out.faccao = limpaNome(out.faccao, 40);
  out.modulos = [...new Set((Array.isArray(out.modulos) ? out.modulos : base.modulos).filter(m => M.MODULOS[m]))];
  out.hierarquia = (Array.isArray(out.hierarquia) ? out.hierarquia : base.hierarquia).map(h => limpaNome(h, 40)).filter(Boolean).slice(0, LIMITES.hierarquia);
  if (!out.hierarquia.length) out.hierarquia = [...M.TIPOS[out.tipo].hierarquia];
  out.acesso = { membro: limpaNome(out.acesso?.membro, 40) || M.TIPOS[out.tipo].acesso.membro, lideranca: limpaNome(out.acesso?.lideranca, 40) || M.TIPOS[out.tipo].acesso.lideranca };
  out.estilo = E.normalizar(out.estilo);
  out.modo = ['somar', 'reorganizar', 'zero'].includes(out.modo) ? out.modo : 'reorganizar';
  out.vozes = out.vozes == null ? null : Math.max(0, Math.min(10, Number(out.vozes) || 0));
  out.renomear = Object.fromEntries(Object.entries(out.renomear && typeof out.renomear === 'object' ? out.renomear : {})
    .map(([k, v]) => [String(k).slice(0, 40), limpaNome(v, 60)]).filter(([, v]) => v).slice(0, 80));
  out.remover = [...new Set((Array.isArray(out.remover) ? out.remover : []).map(String))].slice(0, 80);
  out.extras = (Array.isArray(out.extras) ? out.extras : []).filter(x => x && CAT_CHAVES.has(x.cat) && limpaNome(x.nome))
    .map((x, i) => ({ chave: /^x\d+$/.test(x.chave) ? x.chave : `x${i + 1}`, cat: x.cat, nome: limpaNome(x.nome), tipo: x.tipo === 'voz' ? 'voz' : 'texto' }))
    .slice(0, LIMITES.extras);
  out.v = 1;
  return out;
}
const CAT_CHAVES = new Set(M.CATEGORIAS.map(c => c.chave));

// ---------------------------------------------------------------- planta
function gerarPlanta(rascunho) {
  const r = normalizarRascunho(rascunho);
  const tipo = M.TIPOS[r.tipo];
  const tam = M.TAMANHOS[r.tamanho];
  const est = r.estilo;
  const tem = (mod) => !mod || r.modulos.includes(mod);
  const nomeBase = (c) => r.renomear[c.chave] || tipo.nomes?.[c.chave] || c.nome;
  const faccao = r.faccao || tipo.rotulo;

  // cargos: hierarquia (topo para baixo, em degradê), depois acesso e especiais
  const paleta = E.cores(est.paleta, r.hierarquia.length);
  const cargos = r.hierarquia.map((h, i) => ({
    chave: `rank${i + 1}`, base: h, nome: E.nomeCargo(h, est, i), cor: paleta[i], separado: true, papel: 'rank',
  }));
  cargos.push({ chave: 'lideranca', base: r.acesso.lideranca, nome: E.nomeCargo(r.acesso.lideranca, est), cor: 0, separado: false, papel: 'acesso', liga: 'cargo_tribunal_id' });
  for (const esp of M.ESPECIAIS) if (tem(esp.mod)) cargos.push({ chave: esp.chave, base: esp.nome, nome: E.nomeCargo(esp.nome, est), cor: esp.cor, separado: false, papel: 'especial', liga: esp.liga });
  cargos.push({ chave: 'membro', base: r.acesso.membro, nome: E.nomeCargo(r.acesso.membro, est), cor: 0, separado: false, papel: 'acesso', liga: 'cargo_aprovado_id' });

  // categorias e canais
  const removidos = new Set(r.remover);
  const vozes = r.vozes ?? tam.vozes;
  const categorias = [];
  for (const cat of M.CATEGORIAS) {
    if (!tem(cat.mod)) continue;
    const canais = [];
    for (const c of cat.canais) {
      if (!tem(c.mod) || (c.extra && !tam.extras.includes(c.extra)) || removidos.has(c.chave)) continue;
      const tipoCanal = c.tipo || 'texto';
      const qtd = c.repetir === 'vozes' ? vozes : 1;
      for (let n = 1; n <= qtd; n++) {
        const chave = qtd > 1 || c.repetir ? `${c.chave}${n}` : c.chave;
        if (removidos.has(chave)) continue;
        const base = r.renomear[chave] || (c.repetir ? `${nomeBase(c)} ${n}` : nomeBase(c));
        canais.push({
          chave, base, nome: E.nomeCanal(base, c.emoji, tipoCanal, est), emoji: c.emoji, tipo: tipoCanal,
          ve: c.ve || cat.ve, escreve: c.escreve || 'todos', topico: c.topico || null, painel: c.painel || null,
          liga: c.liga || null, recrutador: !!c.recrutador, boasVindas: !!c.boasVindas, sinonimos: c.sinonimos || [],
        });
      }
    }
    for (const x of r.extras.filter(e => e.cat === cat.chave)) {
      const emoji = x.tipo === 'voz' ? '🔊' : '💬';
      canais.push({ chave: x.chave, base: x.nome, nome: E.nomeCanal(x.nome, emoji, x.tipo, est), emoji, tipo: x.tipo, ve: cat.ve, escreve: 'todos', topico: null, painel: null, liga: null, recrutador: false, sinonimos: [], extra: true });
    }
    if (!canais.length) continue;
    const baseCat = r.renomear[`cat:${cat.chave}`] || (cat.nome === '{faccao}' ? faccao : cat.nome);
    const emojiCat = cat.emoji === '{tipo}' ? tipo.emoji : cat.emoji;
    categorias.push({ chave: cat.chave, base: baseCat, nome: E.nomeCategoria(baseCat, emojiCat, est), emoji: emojiCat, ve: cat.ve, canais });
  }

  return { v: 1, faccao, tipo: r.tipo, cargos, categorias, modulos: r.modulos, modo: r.modo, estilo: est };
}

// Problemas que impedem construir (lista de textos; vazia = ok)
function validar(planta) {
  const prob = [];
  const total = planta.categorias.reduce((s, c) => s + c.canais.length + 1, 0);
  if (total > LIMITES.canais) prob.push(`A planta tem ${total} canais; o Discord aceita ${LIMITES.canais}.`);
  for (const c of planta.categorias) if (c.canais.length > LIMITES.porCategoria) prob.push(`A categoria ${c.base} passou de ${LIMITES.porCategoria} canais.`);
  if (planta.cargos.length > LIMITES.cargos) prob.push('Cargos demais.');
  const nomesCargo = new Set();
  for (const r of planta.cargos) {
    if (!r.nome.trim()) prob.push('Há um cargo sem nome.');
    const k = r.nome.toLowerCase();
    if (nomesCargo.has(k)) prob.push(`O cargo "${r.base}" aparece duas vezes. Troque um dos nomes.`);
    nomesCargo.add(k);
  }
  return prob;
}

// Contagem para os resumos
const contar = (planta) => ({
  categorias: planta.categorias.length,
  canais: planta.categorias.reduce((s, c) => s + c.canais.length, 0),
  vozes: planta.categorias.reduce((s, c) => s + c.canais.filter(x => x.tipo === 'voz').length, 0),
  cargos: planta.cargos.length,
});

// ---------------------------------------------------------------- "Descrever" sem IA
const norm = (s) => E.semAcento(String(s || '')).toLowerCase();

// Lê o texto do usuário e devolve o que entendeu (nunca age sozinho: a tela mostra e o usuário confirma)
function entender(texto) {
  const t = ` ${norm(texto).replace(/[^a-z0-9 ]+/g, ' ')} `;
  const achou = { tipo: null, tamanho: null, modulos: [], faccao: null, pistas: [] };
  let melhor = 0;
  for (const [k, tp] of Object.entries(M.TIPOS)) {
    const pontos = tp.palavras.filter(p => t.includes(` ${norm(p)} `)).length;
    if (pontos > melhor) { melhor = pontos; achou.tipo = k; }
  }
  if (achou.tipo) achou.pistas.push(`tipo: ${M.TIPOS[achou.tipo].rotulo}`);
  const num = Math.max(0, ...[...t.matchAll(/ (\d{1,4}) ?(membros|pessoas|players|jogadores|cara|caras|integrantes)?/g)].map(m => (m[2] || /membro|pessoa|player|jogador|integrante/.test(t) ? Number(m[1]) : 0)));
  if (num) achou.tamanho = num <= 20 ? 'p' : num <= 60 ? 'm' : num <= 150 ? 'g' : 'xg';
  else if (/ (pequena|pequeno|poucos|comecando|inicio) /.test(t)) achou.tamanho = 'p';
  else if (/ (grande|enorme|muita gente|lotada) /.test(t)) achou.tamanho = 'g';
  if (achou.tamanho) achou.pistas.push(`tamanho: ${M.TAMANHOS[achou.tamanho].rotulo}`);
  const MOD = {
    rh: ['recrutamento', 'recrutar', 'ficha', 'fichas', 'alistamento', 'set', 'entrevista'],
    ponto: ['ponto', 'bate ponto', 'horas', 'servico', 'expediente'],
    farm: ['farm', 'farme', 'meta', 'metas', 'bau', 'entrega', 'entregas', 'producao'],
    tribunal: ['tribunal', 'punicao', 'punicoes', 'advertencia', 'multa', 'suspensao', 'corregedoria'],
    plantao: ['plantao', 'escala', 'cobertura'],
    organo: ['organograma', 'hierarquia'],
    aliancas: ['diplomacia', 'alianca', 'aliancas', 'rival', 'rivais', 'parceria'],
    sugestoes: ['sugestao', 'sugestoes', 'ideias'],
    boletim: ['boletim', 'relatorio semanal'],
  };
  for (const [m, ps] of Object.entries(MOD)) if (ps.some(p => t.includes(` ${p} `))) achou.modulos.push(m);
  if (achou.modulos.length) achou.pistas.push(`módulos: ${achou.modulos.map(m => M.MODULOS[m].rotulo).join(', ')}`);
  const nome = String(texto || '').match(/(?:chamad[ao]|nome(?: [ée])?|se chama)\s+["“]?([\p{L}0-9 ]{2,30}?)["”]?(?=[,.;!\n]| com | de | e |$)/iu);
  if (nome) { achou.faccao = limpaNome(nome[1], 40); achou.pistas.push(`nome: ${achou.faccao}`); }
  return achou;
}

module.exports = { LIMITES, rascunhoPadrao, normalizarRascunho, gerarPlanta, validar, contar, entender };
