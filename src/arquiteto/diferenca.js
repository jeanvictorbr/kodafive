// Diferença: compara a planta com o servidor e gera a lista de ações da obra, conforme o modo.
//   somar       = só cria o que falta; o que existe fica como está
//   reorganizar = cria o que falta e renomeia/move/acerta permissões do que reconheceu; nunca apaga
//   zero        = cria tudo novo; canais antigos vão para a categoria ARQUIVO (escondida). Cargos com o mesmo
//                 nome são reaproveitados para ninguém perder cargo.
const { casar } = require('./casador');
const { canaisDe } = require('./leitor');
const { LIMITES } = require('./planta');

function calcular(planta, foto, cfg = {}) {
  const modo = planta.modo;
  const casa = casar(planta, foto, modo === 'zero' ? {} : cfg);
  if (modo === 'zero') { casa.canal.clear(); casa.categoria.clear(); }
  const existentes = new Map(canaisDe(foto).map(c => [c.id, c]));
  const catsExist = new Map(foto.categorias.map(c => [c.id, c]));
  const cargosExist = new Map(foto.cargos.map(r => [r.id, r]));
  const acoes = [];
  const avisos = [];
  const r = { criar: 0, renomear: 0, mover: 0, permissoes: 0, arquivar: 0, manter: 0, cargosNovos: 0, cargosEditados: 0, canaisNovos: 0 };
  const estado = new Map(); // chave -> 'novo' | 'muda' | 'mantem' (para a prévia)

  // ---- cargos
  for (const c of planta.cargos) {
    const id = casa.cargo.get(c.chave);
    const ex = id && cargosExist.get(id);
    if (!ex) { acoes.push({ t: 'cargo.criar', chave: c.chave }); r.cargosNovos++; estado.set(`cargo:${c.chave}`, 'novo'); continue; }
    const muda = modo !== 'somar' && (ex.nome !== c.nome || (c.cor && ex.cor !== c.cor) || ex.separado !== c.separado);
    if (muda && !ex.editavel) {
      avisos.push(`O cargo **${ex.nome}** está acima do cargo do bot: vou usar como está, sem renomear.`);
      acoes.push({ t: 'cargo.usar', chave: c.chave, id });
      estado.set(`cargo:${c.chave}`, 'mantem');
    } else if (muda) {
      acoes.push({ t: 'cargo.editar', chave: c.chave, id, antes: { nome: ex.nome, cor: ex.cor, separado: ex.separado } });
      r.cargosEditados++; estado.set(`cargo:${c.chave}`, 'muda');
    } else { acoes.push({ t: 'cargo.usar', chave: c.chave, id }); estado.set(`cargo:${c.chave}`, 'mantem'); }
  }
  if (modo !== 'somar') acoes.push({ t: 'cargos.ordenar' });

  // ---- categorias e canais
  for (const cat of planta.categorias) {
    const cid = casa.categoria.get(cat.chave);
    const cex = cid && catsExist.get(cid);
    if (!cex) { acoes.push({ t: 'cat.criar', chave: cat.chave }); r.criar++; estado.set(`cat:${cat.chave}`, 'novo'); }
    else if (modo === 'somar') { acoes.push({ t: 'cat.usar', chave: cat.chave, id: cid }); estado.set(`cat:${cat.chave}`, 'mantem'); }
    else {
      const renomeia = cex.nome !== cat.nome;
      acoes.push({ t: 'cat.editar', chave: cat.chave, id: cid, antes: { nome: cex.nome, overwrites: cex.overwrites } });
      if (renomeia) r.renomear++;
      r.permissoes++;
      estado.set(`cat:${cat.chave}`, renomeia ? 'muda' : 'mantem');
    }

    for (const c of cat.canais) {
      const id = casa.canal.get(c.chave);
      const ex = id && existentes.get(id);
      if (!ex) { acoes.push({ t: 'canal.criar', chave: c.chave, cat: cat.chave }); r.canaisNovos++; r.criar++; estado.set(c.chave, 'novo'); continue; }
      if (modo === 'somar') { acoes.push({ t: 'canal.usar', chave: c.chave, id }); r.manter++; estado.set(c.chave, 'mantem'); continue; }
      const renomeia = ex.nome !== c.nome;
      const move = ex.pai !== (cid || null) || !cex;
      acoes.push({ t: 'canal.editar', chave: c.chave, cat: cat.chave, id, antes: { nome: ex.nome, pai: ex.pai, posicao: ex.posicao, topico: ex.topico, overwrites: ex.overwrites, sincronizado: ex.sincronizado } });
      if (renomeia) r.renomear++;
      if (move) r.mover++;
      r.permissoes++;
      estado.set(c.chave, renomeia || move ? 'muda' : 'mantem');
    }
  }

  // ---- arquivo (só no modo zero): tudo que não é da planta vai para a categoria ARQUIVO, escondida
  if (modo === 'zero') {
    const fora = canaisDe(foto).filter(c => !c.sistema && c.tipo !== 'categoria');
    const lotes = Math.ceil(fora.length / LIMITES.porCategoria);
    for (let i = 0; i < lotes; i++) acoes.push({ t: 'arquivo.criar', n: i + 1 });
    fora.forEach((c, i) => acoes.push({ t: 'canal.arquivar', id: c.id, lote: Math.floor(i / LIMITES.porCategoria) + 1, antes: { nome: c.nome, pai: c.pai, posicao: c.posicao, overwrites: c.overwrites, sincronizado: c.sincronizado } }));
    for (const cat of foto.categorias) {
      const sobra = cat.canais.some(c => c.sistema);
      if (!sobra) acoes.push({ t: 'cat.apagarVazia', id: cat.id, antes: { nome: cat.nome, posicao: cat.posicao, overwrites: cat.overwrites } });
    }
    r.arquivar = fora.length;
    if (foto.sistema.length) avisos.push('Os canais de regras e de atualizações do Discord (Comunidade) não são mexidos.');
  }
  if (modo !== 'somar') acoes.push({ t: 'canais.ordenar' });

  // ---- deixar o bot pronto
  acoes.push({ t: 'ligar' });
  for (const cat of planta.categorias) for (const c of cat.canais) {
    if (c.painel) acoes.push({ t: 'publicar', painel: c.painel, chave: c.chave });
    if (c.boasVindas && estado.get(c.chave) === 'novo') acoes.push({ t: 'boasvindas', chave: c.chave });
  }

  // ---- limites do Discord
  const bloqueios = [];
  const novosCanais = acoes.filter(a => a.t === 'canal.criar' || a.t === 'cat.criar' || a.t === 'arquivo.criar').length;
  const apagados = acoes.filter(a => a.t === 'cat.apagarVazia').length;
  if (foto.totalCanais + novosCanais - apagados > LIMITES.canais) bloqueios.push(`O servidor ficaria com mais de ${LIMITES.canais} canais (limite do Discord). Use o modo Somar ou tire canais da planta.`);
  if (foto.cargos.length + r.cargosNovos > LIMITES.cargos) bloqueios.push(`O servidor ficaria com mais de ${LIMITES.cargos} cargos (limite do Discord).`);

  // reconhecidos, para mostrar ao usuário
  const reconhecidos = { canais: [...casa.canal.values()].length, cargos: [...casa.cargo.values()].length, categorias: [...casa.categoria.values()].length };
  return { acoes, resumo: r, avisos, bloqueios, estado, casa, reconhecidos };
}

module.exports = { calcular };
