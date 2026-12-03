// Dados da prévia (o que a imagem e o texto mostram), a partir da planta e da diferença. Puro.
const M = require('./modelos');

const MODO = { somar: 'SOMAR', reorganizar: 'REORGANIZAR', zero: 'COMEÇAR DO ZERO' };

// O que fica ligado no bot, em frases curtas
function ligados(planta) {
  const nome = (chave) => planta.categorias.flatMap(c => c.canais).find(c => c.chave === chave)?.nome;
  const cargo = (chave) => planta.cargos.find(r => r.chave === chave)?.nome;
  const l = [];
  const tem = (m) => planta.modulos.includes(m);
  if (tem('rh') && nome('ficha')) l.push(`Fichas em #${nome('ficha')}`);
  if (tem('ponto') && nome('ponto')) l.push(`Ponto ao vivo em #${nome('ponto')}`);
  if (tem('farm') && nome('farm')) l.push(`Farm em #${nome('farm')}`);
  if (tem('tribunal')) l.push(`Tribunal com @${cargo('lideranca')}`);
  if (tem('plantao') && nome('plantao')) l.push(`Plantão em #${nome('plantao')}`);
  if (tem('organo') && nome('organo')) l.push(`Organograma em #${nome('organo')}`);
  l.push(`Aprovado na ficha recebe @${cargo('membro')}`);
  return l.slice(0, 7);
}

function dados(planta, dif, { cor, semente } = {}) {
  const est = dif?.estado || new Map();
  const arquivo = dif?.resumo?.arquivar || 0;
  const r = dif?.resumo;
  const partes = [];
  if (r) {
    const novos = r.canaisNovos, cargos = r.cargosNovos;
    if (novos) partes.push(`cria ${novos} ${novos === 1 ? 'canal' : 'canais'}`);
    if (cargos) partes.push(`${cargos} ${cargos === 1 ? 'cargo' : 'cargos'}`);
    if (r.renomear) partes.push(`renomeia ${r.renomear}`);
    if (arquivo) partes.push(`guarda ${arquivo} no arquivo`);
  }
  return {
    kicker: `PRÉVIA • MODO ${MODO[planta.modo] || ''}`,
    titulo: planta.faccao,
    cor, semente,
    resumo: partes.length ? partes.join(' • ') : 'nada muda',
    categorias: planta.categorias.map(c => ({
      nome: c.nome, estado: est.get(`cat:${c.chave}`) || 'novo',
      canais: c.canais.map(ch => ({ nome: ch.nome, tipo: ch.tipo, estado: est.get(ch.chave) || 'novo' })),
    })),
    cargos: planta.cargos.map(r => ({ nome: r.nome, cor: r.cor, estado: est.get(`cargo:${r.chave}`) || 'novo', nota: r.papel === 'acesso' ? 'ACESSO' : null })),
    ligados: ligados(planta),
    arquivo,
  };
}

// Tabela "quem vê o quê" em texto
const VE = { todos: 'todo mundo', membros: 'membros', lideranca: 'só a liderança' };
const ESCREVE = { todos: 'conversa', ninguem: 'só leitura' };
function quemVe(planta) {
  return planta.categorias.map(c => `**${c.nome}** — ${VE[c.ve]}\n${c.canais.map(ch => `-# ${ch.tipo === 'voz' ? '🔊' : '#'} ${ch.nome} • ${VE[ch.ve]}${ch.tipo === 'voz' ? '' : ` • ${ESCREVE[ch.escreve]}`}${ch.recrutador ? ' • + recrutadores' : ''}`).join('\n')}`).join('\n');
}

const rotuloTipo = (t) => `${M.TIPOS[t]?.emoji || ''} ${M.TIPOS[t]?.rotulo || t}`;

module.exports = { dados, ligados, quemVe, rotuloTipo, MODO };
