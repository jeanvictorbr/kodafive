// Arquiteto: monta o servidor da facção (categorias, canais, cargos, permissões) e já deixa o bot configurado.
// Telas: Início -> Estúdio (prévia em imagem) -> Ajuste fino / Canais / Facção / Módulos -> Construir -> Obra ao vivo.
// O motor (planta, estilos, leitor, casador, diferença, pedreiro) fica em src/arquiteto e não conhece o KodaFive:
// tudo o que é do bot entra aqui pelo `adaptador`.
const crypto = require('crypto');
const { SlashCommandBuilder, InteractionContextType, PermissionFlagsBits } = require('discord.js');
const kit = require('../ui/kit');
const T = require('../ui/theme');
const nav = require('../ui/nav');
const db = require('../core/db');
const dc = require('../core/discord');
const permbot = require('../core/permbot');
const cfgRepo = require('../repo/config');
const repo = require('../repo/arquiteto');
const { log } = require('../core/log');
const { personalizar } = require('../ui/marca');
const plantaImg = require('../ui/plantaImg');
const M = require('../arquiteto/modelos');
const E = require('../arquiteto/estilos');
const P = require('../arquiteto/planta');
const leitor = require('../arquiteto/leitor');
const { calcular } = require('../arquiteto/diferenca');
const previa = require('../arquiteto/previa');
const pedreiro = require('../arquiteto/pedreiro');

const L = log('arquiteto');
const { P: BIT } = permbot;
const DIAS_DESFAZER = 7;

// ---------------------------------------------------------------- rascunho
function nomeSugerido(guild, cfg) {
  if (cfg?.nome_faccao && cfg.nome_faccao !== 'Nossa Facção') return cfg.nome_faccao.slice(0, 40); // 'Nossa Facção' é o padrão do banco
  const n = String(guild?.name || '').split(/[|•·\-–—[\](){}]/)[0].trim();
  return n.length >= 2 ? n.slice(0, 40) : '';
}

async function novoRascunho(ctx, tipo) {
  const r = P.rascunhoPadrao(tipo);
  if (!(await ctx.premium())) r.modulos = r.modulos.filter(m => !M.MODULOS[m].premium);
  r.faccao = nomeSugerido(ctx.guild, await ctx.cfg());
  return P.normalizarRascunho(r);
}

async function rascunhoDe(ctx) {
  const d = await repo.rascunho(ctx.gid);
  return d ? P.normalizarRascunho(d) : null;
}
const guardar = (ctx, r) => repo.salvarRascunho(ctx.gid, ctx.uid, P.normalizarRascunho(r));

// ---------------------------------------------------------------- análise
async function analisar(ctx, r) {
  const premium = await ctx.premium();
  const usado = { ...r, modulos: premium ? r.modulos : r.modulos.filter(m => !M.MODULOS[m].premium) };
  const planta = P.gerarPlanta(usado);
  const foto = leitor.ler(ctx.guild);
  const dif = calcular(planta, foto, await ctx.cfg());
  return { planta, foto, dif, problemas: [...P.validar(planta), ...dif.bloqueios], premium };
}

// Permissões de servidor que a obra precisa
const PRECISA = [BIT.ManageChannels, BIT.ManageRoles];
const faltaPerm = (guild) => permbot.noServidor(guild, PRECISA)?.falta || [];
const linkReautorizar = (ctx) => `https://discord.com/oauth2/authorize?client_id=${ctx.client.application?.id || ctx.client.user?.id}`
  + `&permissions=${permbot.CONVITE | BIT.ManageChannels}&guild_id=${ctx.gid}&disable_guild_select=true&integration_type=0&scope=bot+applications.commands`;

// ---------------------------------------------------------------- prévia em imagem (com cache pelo conteúdo)
const IMAGENS = new Map();
const hexCor = (n) => `#${Number(n || 0x8B5CF6).toString(16).padStart(6, '0')}`;
async function imagem(gid, planta, dif) {
  const topo = planta.cargos.find(c => c.papel === 'rank' && c.cor)?.cor;
  const d = previa.dados(planta, dif, { cor: hexCor(topo || T.MODULOS.arquiteto.cor), semente: (parseInt(String(gid).slice(-6), 10) || 7) % 97 });
  const h = crypto.createHash('sha1').update(JSON.stringify(d)).digest('hex').slice(0, 20);
  if (IMAGENS.has(h)) return IMAGENS.get(h);
  const buf = await plantaImg.gerar(`arq:${h}`, d);
  if (buf) {
    IMAGENS.set(h, buf);
    while (IMAGENS.size > 30) IMAGENS.delete(IMAGENS.keys().next().value);
  }
  return buf;
}

// Versão em texto da prévia (quando a imagem não sai)
const MARCA_ESTADO = { novo: '🟢', muda: '🟡', mantem: '⚪' };
function arvore(planta, dif, max = 3200) {
  const est = dif?.estado || new Map();
  let s = '';
  for (const c of planta.categorias) {
    const bloco = `**${c.nome}** ${MARCA_ESTADO[est.get(`cat:${c.chave}`) || 'novo']}\n${c.canais.map(ch => `-# ${MARCA_ESTADO[est.get(ch.chave) || 'novo']} ${ch.tipo === 'voz' ? '🔊' : '#'} ${ch.nome}`).join('\n')}\n`;
    if (s.length + bloco.length > max) { s += '-# …'; break; }
    s += bloco;
  }
  return `${s}\n-# 🟢 novo • 🟡 muda • ⚪ fica como está`;
}

// ---------------------------------------------------------------- textos de apoio
const MODOS = {
  somar: { rotulo: 'Somar', e: '➕', d: 'Só cria o que falta. O que você já tem fica como está.' },
  reorganizar: { rotulo: 'Reorganizar', e: '🧹', d: 'Cria o que falta e arruma o que reconheceu. Nada é apagado.' },
  zero: { rotulo: 'Começar do zero', e: '🆕', d: 'Monta tudo novo. Os canais antigos vão para um arquivo escondido.' },
};
const exemploEstilo = (est, faccao = 'facção', emoji = '🔫') =>
  `${E.nomeCategoria(faccao, emoji, est)}  ${E.nomeCanal('bate ponto', '⏱️', 'texto', est)}`.slice(0, 100);

const opTipos = (atual) => Object.entries(M.TIPOS).map(([k, t]) => ({ rotulo: t.rotulo, valor: k, descricao: t.descricao, emoji: { name: t.emoji }, padrao: k === atual }));

function cabecalhoEstudio(planta, r) {
  return `# ${T.e('arquiteto')} ${planta.faccao}\n-# ${previa.rotuloTipo(r.tipo)} • ${M.TAMANHOS[r.tamanho].rotulo} • modo **${MODOS[r.modo].rotulo}**`;
}

// ---------------------------------------------------------------- telas
async function inicio(ctx) {
  const [r, ultima] = await Promise.all([rascunhoDe(ctx), repo.ultima(ctx.gid)]);
  const falta = faltaPerm(ctx.guild);
  const itens = [
    kit.texto(`# ${T.e('arquiteto')} Arquiteto\nMonte o servidor da sua organização em poucos minutos: categorias, canais, cargos, permissões e o bot já configurado.\n-# Você vê a prévia antes de qualquer mudança e pode desfazer tudo por ${DIAS_DESFAZER} dias.`),
    kit.sep(),
    kit.texto('### 1 • Modelo pronto\nEscolha o tipo da organização. Dá para ajustar tudo depois.'),
    kit.linha(kit.menu({ id: 'arquiteto:modelo', placeholder: 'Escolha o tipo da sua organização', opcoes: opTipos() })),
    kit.texto('### 2 • Do seu jeito\n**Descrever**: escreva como é a facção e o Arquiteto entende.\n**Personalizar**: cinco perguntas rápidas.'),
    kit.linha(
      kit.botao({ id: 'arquiteto:descrever', rotulo: 'Descrever', emoji: '💬', estilo: 'primario' }),
      kit.botao({ id: 'arquiteto:perso', rotulo: 'Personalizar', emoji: '🎛️' }),
    ),
  ];
  if (r) {
    itens.push(kit.sep(), kit.secao(`**Rascunho salvo** • ${r.faccao || M.TIPOS[r.tipo].rotulo}\n-# ${previa.rotuloTipo(r.tipo)} • estilo ${E.ESTILOS_PRONTOS[r.estilo.preset]?.rotulo || 'personalizado'}`,
      kit.botao({ id: 'arquiteto:estudio', rotulo: 'Continuar', emoji: '▶️', estilo: 'sucesso' })));
  }
  if (ultima) {
    const quando = Math.floor(new Date(ultima.criado_em).getTime() / 1000);
    itens.push(kit.secao(`**Última obra** • ${STATUS[ultima.status]?.rotulo || ultima.status}\n-# ${ultima.planta?.faccao || ''} • <t:${quando}:R>`,
      kit.botao({ id: `arquiteto:obra:${ultima.id}`, rotulo: 'Ver obra', emoji: '🏗️' })));
  }
  if (falta.length) {
    itens.push(kit.sep(), kit.texto(`### ⚠️ Falta permissão para construir\nO bot precisa de **${falta.join('**, **')}**. Clique abaixo para autorizar de novo neste servidor (não pede Administrador).`),
      kit.linha(kit.botao({ url: linkReautorizar(ctx), rotulo: 'Autorizar permissões', emoji: '🔐' })));
  }
  itens.push(kit.sep(), nav.voltar());
  return kit.msg(kit.painel('arquiteto', itens), { efemero: true });
}

async function estudio(ctx, r, { nota } = {}) {
  await ctx.adiar(); // a prévia em imagem pode passar dos 3 s do Discord: adia antes de desenhar
  const a = await analisar(ctx, r);
  const { planta, dif } = a;
  const buf = await imagem(ctx.gid, planta, dif);
  const cont = P.contar(planta);
  const rec = dif.reconhecidos;
  const linhas = [`**${cont.categorias}** categorias • **${cont.canais}** canais (${cont.vozes} de voz) • **${cont.cargos}** cargos`];
  if (planta.modo !== 'zero' && (rec.canais || rec.cargos)) linhas.push(`-# Reconheci ${rec.canais} ${rec.canais === 1 ? 'canal' : 'canais'} e ${rec.cargos} ${rec.cargos === 1 ? 'cargo' : 'cargos'} que você já tem: ${planta.modo === 'somar' ? 'ficam como estão' : 'vou reaproveitar'}.`);
  for (const av of dif.avisos.slice(0, 3)) linhas.push(`-# ⚠️ ${av}`);
  for (const p of a.problemas) linhas.push(`⛔ ${p}`);
  if (!a.premium && r.modulos.some(m => M.MODULOS[m].premium)) linhas.push(`-# 💎 ${r.modulos.filter(m => M.MODULOS[m].premium).map(m => M.MODULOS[m].rotulo).join(', ')} só entram com o Premium.`);

  const presetAtual = r.estilo.preset;
  const opEstilos = Object.entries(E.ESTILOS_PRONTOS).map(([k, p]) => ({
    rotulo: `Estilo ${p.rotulo}`, valor: k, descricao: exemploEstilo({ ...p, preset: k }, planta.faccao, M.TIPOS[r.tipo].emoji), padrao: k === presetAtual,
  }));
  if (presetAtual === 'personalizado') opEstilos.unshift({ rotulo: 'Estilo personalizado (seu ajuste fino)', valor: '_perso', descricao: exemploEstilo(r.estilo, planta.faccao, M.TIPOS[r.tipo].emoji), padrao: true, emoji: '🎨' });

  const itens = [
    kit.texto(cabecalhoEstudio(planta, r)),
    nota ? kit.texto(`> ${nota}`) : null,
    buf ? kit.galeria('attachment://arquiteto.jpg') : kit.texto(arvore(planta, dif)),
    kit.texto(linhas.join('\n')),
    kit.sep(),
    kit.linha(kit.menu({ id: 'arquiteto:tipo', placeholder: 'Tipo da organização', opcoes: opTipos(r.tipo) })),
    kit.linha(kit.menu({ id: 'arquiteto:preset', placeholder: 'Estilo dos nomes', opcoes: opEstilos })),
    kit.linha(kit.menu({ id: 'arquiteto:modo', placeholder: 'O que fazer com o que já existe',
      opcoes: Object.entries(MODOS).map(([k, m]) => ({ rotulo: `Modo: ${m.rotulo}`, valor: k, descricao: m.d, emoji: { name: m.e }, padrao: k === r.modo })) })),
    kit.linha(
      kit.botao({ id: 'arquiteto:faccao', rotulo: 'Facção e cargos', emoji: '✏️' }),
      kit.botao({ id: 'arquiteto:modulos', rotulo: 'Módulos', emoji: '🧩' }),
      kit.botao({ id: 'arquiteto:canais', rotulo: 'Canais', emoji: '#️⃣' }),
      kit.botao({ id: 'arquiteto:fino', rotulo: 'Ajuste fino', emoji: '🎨' }),
      kit.botao({ id: 'arquiteto:quem', rotulo: 'Quem vê o quê', emoji: '👁️' }),
    ),
    kit.sep(),
    kit.linha(
      kit.botao({ id: 'arquiteto:construir', rotulo: 'Construir', emoji: '🏗️', estilo: 'sucesso', desativado: a.problemas.length > 0 }),
      kit.botao({ id: 'arquiteto:recomecar', rotulo: 'Recomeçar', emoji: '🗑️', estilo: 'perigo' }),
      kit.botao({ id: 'arquiteto:inicio', rotulo: 'Início', emoji: 'voltar' }),
    ),
  ];
  const payload = kit.msg(kit.painel('arquiteto', itens), { efemero: true });
  return buf ? { ...payload, files: [{ attachment: buf, name: 'arquiteto.jpg' }] } : payload;
}

// ---- ajuste fino: cada opção mostra o nome já transformado
const FINO = [
  { campo: 'fonte', nome: 'Fonte', mapa: E.FONTES, ex: (e) => E.nomeCanal('bate ponto', '⏱️', 'texto', e) },
  { campo: 'sep', nome: 'Separador', mapa: E.SEPARADORES, ex: (e) => E.nomeCanal('bate ponto', '⏱️', 'texto', e) },
  { campo: 'juntar', nome: 'Entre as palavras', mapa: E.JUNCOES, ex: (e) => E.nomeCanal('metas de farm', '📦', 'texto', e) },
  { campo: 'caixa', nome: 'Letras', mapa: E.CAIXAS, ex: (e) => `${E.nomeCanal('rádio 1', '🔊', 'voz', e)}  ${E.nomeCanal('geral', '💬', 'texto', e)}` },
  { campo: 'emoji', nome: 'Emoji', mapa: {
    colorido: { rotulo: 'Colorido antes do nome' }, 'colorido-depois': { rotulo: 'Colorido depois do nome' },
    simbolo: { rotulo: 'Símbolo discreto antes' }, 'simbolo-depois': { rotulo: 'Símbolo discreto depois' }, nenhum: { rotulo: 'Sem emoji' },
  }, valor: (e) => (e.emoji === 'nenhum' ? 'nenhum' : `${e.emoji}${e.emojiDepois ? '-depois' : ''}`), aplicar: (e, v) => ({ ...e, emoji: v.split('-')[0], emojiDepois: v.endsWith('-depois') }),
  ex: (e) => E.nomeCanal('geral', '💬', 'texto', e) },
  { campo: 'moldura', nome: 'Categoria', mapa: E.MOLDURAS, ex: (e, f) => E.nomeCategoria(f.faccao, f.emoji, e) },
  { campo: 'cargoMoldura', nome: 'Cargos', mapa: E.MOLDURAS_CARGO, ex: (e, f) => E.nomeCargo(f.cargo, e, 0) },
  { campo: 'cargoFonte', nome: 'Fonte nos cargos', mapa: { normal: { rotulo: 'Cargos com letra normal' }, igual: { rotulo: 'Cargos com a mesma fonte dos canais' } }, ex: (e, f) => E.nomeCargo(f.cargo, e, 0) },
  { campo: 'numerar', nome: 'Hierarquia', mapa: { nao: { rotulo: 'Cargos sem número' }, sim: { rotulo: 'Cargos numerados (01, 02…)' } },
    valor: (e) => (e.numerar ? 'sim' : 'nao'), aplicar: (e, v) => ({ ...e, numerar: v === 'sim' }), ex: (e, f) => E.nomeCargo(f.cargo, e, 0) },
  { campo: 'paleta', nome: 'Cores dos cargos', mapa: E.PALETAS, ex: (e, f, k) => (E.PALETAS[k] ? `Do topo à base: ${E.PALETAS[k].cores.join(' → ')}` : '') },
];

function seletorFino(item, est, f) {
  const atual = item.valor ? item.valor(est) : est[item.campo];
  const opcoes = Object.entries(item.mapa).map(([k, o]) => {
    const teste = item.aplicar ? item.aplicar(est, k) : { ...est, [item.campo]: k };
    return { rotulo: `${item.nome}: ${o.rotulo}`, valor: k, descricao: String(item.ex(teste, f, k) || '').slice(0, 100) || undefined, padrao: k === atual };
  });
  if (item.campo === 'paleta' && /^#/.test(est.paleta)) opcoes.unshift({ rotulo: `Cores dos cargos: cor única ${est.paleta}`, valor: '_unica', padrao: true, emoji: '🎨' });
  return kit.linha(kit.menu({ id: `arquiteto:f:${item.campo}`, placeholder: item.nome, opcoes }));
}

async function fino(ctx, r) {
  const planta = P.gerarPlanta(r);
  const f = { faccao: planta.faccao, emoji: M.TIPOS[r.tipo].emoji, cargo: r.hierarquia[0] || 'Líder' };
  const cat = planta.categorias.find(c => c.chave === 'faccao') || planta.categorias[0];
  const amostra = [
    `**${cat.nome}**`,
    ...cat.canais.slice(0, 4).map(c => `${c.tipo === 'voz' ? '🔊' : '#'} ${c.nome}`),
    ...planta.cargos.filter(c => c.papel === 'rank').slice(0, 3).map(c => `@${c.nome}`),
  ].join('\n');
  const itens = [
    kit.texto(`# 🎨 Ajuste fino\nCada opção já mostra como o nome fica. Ao mexer aqui, o estilo vira **personalizado**.`),
    kit.texto(`### Como está ficando\n${amostra}`),
    kit.sep(),
    ...FINO.map(item => seletorFino(item, r.estilo, f)),
    kit.sep(),
    kit.linha(
      kit.botao({ id: 'arquiteto:estudio', rotulo: 'Ver prévia', emoji: '🖼️', estilo: 'primario' }),
      kit.botao({ id: 'arquiteto:cor', rotulo: 'Cor única nos cargos', emoji: '🎨' }),
    ),
  ];
  return kit.msg(kit.painel('arquiteto', itens), { efemero: true });
}

// ---- canais
function canaisTela(r, catAtual) {
  const planta = P.gerarPlanta(r);
  const completa = P.gerarPlanta({ ...r, remover: [] });
  const cat = planta.categorias.find(c => c.chave === catAtual) || planta.categorias[0];
  const catCompleta = completa.categorias.find(c => c.chave === cat?.chave);
  const tirados = (catCompleta?.canais || []).filter(c => r.remover.includes(c.chave));
  const lista = cat ? cat.canais.map(c => `${c.tipo === 'voz' ? '🔊' : '#'} ${c.nome}${c.extra ? ' `extra`' : ''}`).join('\n') : '—';
  const opCanais = [
    ...(cat?.canais || []).map(c => ({ rotulo: c.base, valor: c.chave, descricao: `${c.nome}${c.painel ? ` • painel de ${M.MODULOS[c.painel]?.rotulo || c.painel}` : ''}`, emoji: { name: c.tipo === 'voz' ? '🔊' : '✏️' } })),
    ...tirados.map(c => ({ rotulo: `Devolver: ${c.base}`, valor: `volta:${c.chave}`, descricao: 'Este canal foi tirado. Clique para pôr de volta.', emoji: { name: '↩️' } })),
  ];
  const itens = [
    kit.texto(`# #️⃣ Canais\nRenomeie, tire ou adicione canais. O nome final segue o estilo escolhido.`),
    kit.linha(kit.menu({ id: 'arquiteto:canal_cat', placeholder: 'Categoria', opcoes: planta.categorias.map(c => ({ rotulo: `Categoria: ${c.base}`, valor: c.chave, descricao: `${c.nome} • ${c.canais.length} canais`, padrao: c.chave === cat?.chave })) })),
    kit.texto(`**${cat?.nome || ''}**\n${lista}${tirados.length ? `\n-# Tirados: ${tirados.map(c => c.base).join(', ')}` : ''}`),
    kit.linha(kit.menu({ id: `arquiteto:canal:${cat?.chave || ''}`, placeholder: 'Escolha um canal para renomear ou tirar', opcoes: opCanais })),
    kit.sep(),
    kit.linha(
      kit.botao({ id: `arquiteto:catnome:${cat?.chave || ''}`, rotulo: 'Renomear categoria', emoji: '✏️' }),
      kit.botao({ id: 'arquiteto:add:texto', rotulo: 'Canal de texto', emoji: '➕' }),
      kit.botao({ id: 'arquiteto:add:voz', rotulo: 'Canal de voz', emoji: '🔊' }),
      kit.botao({ id: 'arquiteto:vozes', rotulo: `Salas de rádio: ${r.vozes ?? M.TAMANHOS[r.tamanho].vozes}`, emoji: '📻' }),
    ),
    kit.linha(
      kit.botao({ id: 'arquiteto:estudio', rotulo: 'Ver prévia', emoji: '🖼️', estilo: 'primario' }),
      kit.botao({ id: 'arquiteto:canais_reset', rotulo: 'Desfazer mudanças nos canais', emoji: '↩️', desativado: !(Object.keys(r.renomear).length || r.remover.length || r.extras.length || r.vozes != null) }),
    ),
  ];
  return kit.msg(kit.painel('arquiteto', itens), { efemero: true });
}

// ---- construir (confirmação)
function frase(a, planta) {
  const canal = (k) => planta.categorias.flatMap(c => c.canais).find(c => c.chave === k)?.nome || k;
  const cat = (k) => planta.categorias.find(c => c.chave === k)?.nome || k;
  const cargo = (k) => planta.cargos.find(c => c.chave === k)?.nome || k;
  switch (a?.t) {
    case 'cargo.criar': return `criando o cargo ${cargo(a.chave)}`;
    case 'cargo.editar': return `ajustando o cargo ${cargo(a.chave)}`;
    case 'cargo.usar': return 'conferindo os cargos';
    case 'cargos.ordenar': return 'organizando a ordem dos cargos';
    case 'cat.criar': return `criando a categoria ${cat(a.chave)}`;
    case 'cat.editar': case 'cat.usar': return `arrumando a categoria ${cat(a.chave)}`;
    case 'canal.criar': return `criando #${canal(a.chave)}`;
    case 'canal.editar': case 'canal.usar': return `arrumando #${canal(a.chave)}`;
    case 'arquivo.criar': return 'preparando o arquivo escondido';
    case 'canal.arquivar': return 'guardando um canal antigo no arquivo';
    case 'cat.apagarVazia': return 'tirando uma categoria que ficou vazia';
    case 'canais.ordenar': return 'organizando a ordem dos canais';
    case 'ligar': return 'configurando o bot';
    case 'publicar': return `publicando o painel de ${M.MODULOS[a.painel]?.rotulo || a.painel}`;
    case 'boasvindas': return 'escrevendo as boas-vindas';
    default: return 'finalizando';
  }
}

async function construirTela(ctx, r) {
  const a = await analisar(ctx, r);
  const { planta, dif } = a;
  const ativa = await repo.ativaDoServidor(ctx.gid);
  const falta = faltaPerm(ctx.guild);
  const voltar = kit.botao({ id: 'arquiteto:estudio', rotulo: 'Voltar', emoji: 'voltar' });
  const itens = [kit.texto(`# 🏗️ Construir ${planta.faccao}\n-# Modo **${MODOS[planta.modo].rotulo}**: ${MODOS[planta.modo].d}`)];

  if (ativa) {
    itens.push(kit.texto(`### Já existe uma obra em andamento\nEspere ela terminar (ou cancele) para começar outra.`),
      kit.linha(kit.botao({ id: `arquiteto:obra:${ativa.id}`, rotulo: 'Ver obra', emoji: '🏗️', estilo: 'primario' }), voltar));
    return kit.msg(kit.painel('arquiteto', itens), { efemero: true });
  }
  if (falta.length) {
    itens.push(kit.texto(`### ⚠️ Falta permissão\nPara criar e arrumar canais e cargos o bot precisa de **${falta.join('**, **')}**.\nAutorize de novo pelo botão (não pede Administrador) e depois clique em **Conferir de novo**.`),
      kit.linha(kit.botao({ url: linkReautorizar(ctx), rotulo: 'Autorizar permissões', emoji: '🔐' }), kit.botao({ id: 'arquiteto:construir', rotulo: 'Conferir de novo', emoji: 'atualizar' }), voltar));
    return kit.msg(kit.painel('arquiteto', itens), { efemero: true });
  }
  if (a.problemas.length) {
    itens.push(kit.texto(`### ⛔ Não dá para construir ainda\n${a.problemas.map(p => `- ${p}`).join('\n')}`), kit.linha(voltar));
    return kit.msg(kit.painel('arquiteto', itens), { efemero: true });
  }

  const rs = dif.resumo;
  const cats = dif.acoes.filter(x => x.t === 'cat.criar').length;
  const paineis = dif.acoes.filter(x => x.t === 'publicar').length;
  const o = [];
  if (rs.canaisNovos || cats) o.push(`🟢 Cria **${rs.canaisNovos}** ${rs.canaisNovos === 1 ? 'canal' : 'canais'}${cats ? ` e **${cats}** ${cats === 1 ? 'categoria' : 'categorias'}` : ''}`);
  if (rs.cargosNovos) o.push(`🟢 Cria **${rs.cargosNovos}** ${rs.cargosNovos === 1 ? 'cargo' : 'cargos'}`);
  if (rs.renomear) o.push(`🟡 Renomeia **${rs.renomear}** que você já tem`);
  if (rs.mover) o.push(`🟡 Move **${rs.mover}** para a categoria certa`);
  if (rs.cargosEditados) o.push(`🟡 Ajusta **${rs.cargosEditados}** ${rs.cargosEditados === 1 ? 'cargo' : 'cargos'} (nome, cor)`);
  if (rs.permissoes) o.push(`🔐 Acerta quem vê cada um de **${rs.permissoes}** canais que já existiam`);
  if (rs.arquivar) o.push(`🗄️ Guarda **${rs.arquivar}** ${rs.arquivar === 1 ? 'canal antigo' : 'canais antigos'} numa categoria **ARQUIVO** escondida (nada é apagado)`);
  if (paineis) o.push(`🧩 Publica **${paineis}** ${paineis === 1 ? 'painel' : 'painéis'} e liga o bot nos canais novos`);
  const minutos = Math.max(1, Math.round((dif.acoes.length * 0.6) / 60));
  itens.push(
    kit.texto(`### O que vai acontecer\n${o.join('\n') || 'Nada muda: o servidor já está igual à planta.'}`),
    dif.avisos.length ? kit.texto(dif.avisos.slice(0, 5).map(x => `-# ⚠️ ${x}`).join('\n')) : null,
    kit.texto(`-# Leva cerca de ${minutos} min. Dá para pausar e cancelar no meio. Depois de pronto, **Desfazer** fica disponível por ${DIAS_DESFAZER} dias e devolve tudo como estava.`),
    kit.sep(),
    kit.linha(
      planta.modo === 'zero'
        ? kit.botao({ id: 'arquiteto:zero', rotulo: 'Confirmar e construir', emoji: '🏗️', estilo: 'perigo' })
        : kit.botao({ id: 'arquiteto:confirmar', rotulo: 'Confirmar e construir', emoji: '🏗️', estilo: 'sucesso' }),
      voltar,
    ),
  );
  return kit.msg(kit.painel('arquiteto', itens), { efemero: true });
}

// ---- obra ao vivo
const STATUS = {
  fila: { rotulo: '⏳ Na fila', cor: 0x94A3B8 },
  rodando: { rotulo: '🔨 Construindo', cor: 0x8B5CF6 },
  pausada: { rotulo: '⏸️ Pausada', cor: 0xF59E0B },
  concluida: { rotulo: '✅ Pronta', cor: 0x10B981 },
  cancelada: { rotulo: '✖️ Cancelada', cor: 0x64748B },
  falhou: { rotulo: '⛔ Não concluída', cor: 0xEF4444 },
  desfazendo: { rotulo: '↩️ Desfazendo', cor: 0xF97316 },
  desfeita: { rotulo: '↩️ Desfeita', cor: 0x64748B },
};
const podeDesfazer = (o) => o.status === 'concluida' && o.fim_em && Date.now() - new Date(o.fim_em).getTime() < DIAS_DESFAZER * 86_400_000;

function telaObra(o) {
  const st = STATUS[o.status] || STATUS.fila;
  const total = o.acoes?.length || 0;
  const planta = o.planta || { categorias: [], cargos: [] };
  const itens = [kit.texto(`# 🏗️ Obra • ${planta.faccao || ''}\n**${st.rotulo}**${o.status === 'fila' && pedreiro.posicao(o.id) > 1 ? ` • ${pedreiro.posicao(o.id) - 1} na frente` : ''}`)];

  if (['fila', 'rodando', 'pausada'].includes(o.status)) {
    itens.push(kit.texto(`${kit.barraViva(total ? o.passo / total : 0)}\n-# Passo ${Math.min(o.passo + 1, total)} de ${total}: ${frase(o.acoes?.[o.passo], planta)}`));
  } else if (o.status === 'desfazendo') {
    itens.push(kit.texto('Devolvendo cada coisa como estava antes. Isso leva alguns instantes.'));
  } else if (o.status === 'concluida') {
    const ids = o.ids || {};
    const canais = (o.criados || []).filter(c => c.tipo === 'canal' && !c.arquivo).length;
    const cargos = (o.criados || []).filter(c => c.tipo === 'cargo').length;
    const atalhos = ['comece', 'ficha', 'geral', 'ponto', 'chat-lid'].filter(k => ids[k]).map(k => `<#${ids[k]}>`);
    itens.push(kit.texto(`Servidor montado. **${canais}** ${canais === 1 ? 'canal criado' : 'canais criados'} e **${cargos}** ${cargos === 1 ? 'cargo criado' : 'cargos criados'}; o resto foi arrumado no lugar.${atalhos.length ? `\n${atalhos.join(' • ')}` : ''}`
      + `\n-# Próximo passo: dê o cargo de liderança para quem comanda (o botão abaixo dá para você).${podeDesfazer(o) ? ` Desfazer disponível até <t:${Math.floor(new Date(o.fim_em).getTime() / 1000 + DIAS_DESFAZER * 86400)}:f>.` : ''}`));
  } else if (o.status === 'desfeita') {
    itens.push(kit.texto('Tudo o que a obra criou foi tirado e o que ela mudou voltou como era.'));
  } else if (o.erro) {
    itens.push(kit.texto(`-# ${o.erro}`));
  }

  const avisos = o.avisos || [];
  if (avisos.length) itens.push(kit.texto(`**Avisos (${avisos.length})**\n${avisos.slice(-6).map(a => `-# ⚠️ ${a}`).join('\n')}`));

  itens.push(kit.sep());
  const b = [];
  if (['fila', 'rodando'].includes(o.status)) {
    b.push(kit.botao({ id: `arquiteto:pausar:${o.id}`, rotulo: 'Pausar', emoji: '⏸️' }), kit.botao({ id: `arquiteto:cancelar:${o.id}`, rotulo: 'Cancelar e desfazer', emoji: '✖️', estilo: 'perigo' }));
  } else if (o.status === 'pausada') {
    b.push(kit.botao({ id: `arquiteto:continuar:${o.id}`, rotulo: 'Continuar', emoji: '▶️', estilo: 'sucesso' }), kit.botao({ id: `arquiteto:cancelar:${o.id}`, rotulo: 'Cancelar e desfazer', emoji: '✖️', estilo: 'perigo' }));
  } else if (o.status === 'concluida') {
    b.push(kit.botao({ id: `arquiteto:lider:${o.id}`, rotulo: 'Me dar o cargo de líder', emoji: '👑', estilo: 'primario' }));
    if (podeDesfazer(o)) b.push(kit.botao({ id: `arquiteto:desfazer:${o.id}`, rotulo: 'Desfazer obra', emoji: '↩️', estilo: 'perigo' }));
  }
  if (!['concluida', 'desfeita', 'cancelada', 'falhou'].includes(o.status)) b.push(kit.botao({ id: `arquiteto:obra:${o.id}`, rotulo: 'Atualizar', emoji: 'atualizar' }));
  b.push(kit.botao({ id: 'arquiteto:inicio', rotulo: 'Início', emoji: 'voltar' }));
  itens.push(kit.linha(...b));
  return kit.msg(kit.painel('arquiteto', itens, { cor: st.cor }), { efemero: true });
}

// ---------------------------------------------------------------- adaptador do pedreiro (o que é do KodaFive)
const sinais = new Map();   // obraId -> 'pausar' | 'cancelar'
const telas = new Map();    // obraId -> { i, desde } interação para atualizar a tela ao vivo (vale 15 min)
const lembrarTela = (id, i) => { telas.set(Number(id), { i, desde: Date.now() }); };

async function mostrarAoVivo(obra, fim = false) {
  const t = telas.get(Number(obra.id));
  const guild = t?.i?.guild;
  if (t && Date.now() - t.desde < 14 * 60_000 && guild) {
    const p = await personalizar(guild, telaObra(obra));
    const ok = await t.i.editReply({ ...p, flags: kit.FLAG_V2 }).then(() => true).catch(() => false);
    if (ok) { if (fim) telas.delete(Number(obra.id)); return true; }
  }
  if (fim) telas.delete(Number(obra.id));
  return false;
}

const CFG_DOS_PAINEIS = ['ponto_msg_id', 'msg_vitrine_farm', 'organograma_msg_id', 'plantao_msg_id', 'canal_plantao_id', 'msg_vitrine_id'];

async function ligar(guild, planta, ids) {
  const cfg = await cfgRepo.obter(guild.id);
  const patch = {};
  let sug = null;
  for (const c of planta.cargos) if (c.liga && ids[`cargo:${c.chave}`]) patch[c.liga] = ids[`cargo:${c.chave}`];
  for (const cat of planta.categorias) for (const c of cat.canais) {
    if (!c.liga || !ids[c.chave]) continue;
    if (c.liga.startsWith('sug:')) sug = ids[c.chave]; else patch[c.liga] = ids[c.chave];
  }
  if (planta.faccao && planta.faccao !== M.TIPOS[planta.tipo]?.rotulo) patch.nome_faccao = planta.faccao;
  // também guarda o que os painéis publicados gravam depois (mensagem salva), para o Desfazer limpar tudo
  const cols = [...new Set([...Object.keys(patch), ...CFG_DOS_PAINEIS])].filter(k => cfgRepo.COLUNAS.has(k));
  const antes = { cfg: Object.fromEntries(cols.map(k => [k, cfg?.[k] ?? null])) };
  if (sug) {
    const s = await db.one('SELECT canal_analise_id FROM config_sugestao WHERE guild_id = $1', [guild.id]);
    antes.sug = s?.canal_analise_id ?? null;
    await db.query('INSERT INTO config_sugestao (guild_id, canal_analise_id) VALUES ($1, $2) ON CONFLICT (guild_id) DO UPDATE SET canal_analise_id = $2', [guild.id, sug]);
  }
  await cfgRepo.salvar(guild.id, patch);
  return antes;
}

async function desligar(guild, antes) {
  if (antes?.cfg && Object.keys(antes.cfg).length) await cfgRepo.salvar(guild.id, antes.cfg);
  if (antes && 'sug' in antes) await db.query('UPDATE config_sugestao SET canal_analise_id = $2 WHERE guild_id = $1', [guild.id, antes.sug]);
}

async function publicar(guild, painel, canalId) {
  const mod = require('../core/router').modulos.find(m => m.nome === painel);
  if (!mod?.publicarEm) return null;
  if (M.MODULOS[painel]?.premium && !(await cfgRepo.premium(await cfgRepo.obter(guild.id)))) return false;
  return mod.publicarEm(guild, canalId);
}

async function boasVindas(guild, canalId, planta, ids) {
  const regras = ids.regras ? `<#${ids.regras}>` : 'as regras';
  const passos = [`1. Leia ${regras} com atenção.`];
  if (ids.ficha) passos.push(`2. Faça sua ficha em <#${ids.ficha}>.`, '3. Aguarde a análise da liderança. Você recebe uma mensagem quando for aprovado.');
  else passos.push('2. Fale com a liderança para entrar.');
  return dc.enviar(guild.client, canalId, kit.msg(kit.painel('arquiteto', [
    kit.texto(`# 👋 Bem-vindo à ${planta.faccao}\nPara fazer parte:\n${passos.join('\n')}`),
    kit.texto(`-# ${T.MARCA.assinatura}`),
  ], { cor: planta.cargos.find(c => c.papel === 'rank' && c.cor)?.cor })));
}

const adaptador = {
  salvar: (obra, campos) => { Object.assign(obra, campos); return repo.atualizar(obra.id, campos); },
  carregar: (id) => repo.obra(id),
  ativas: () => repo.ativas(),
  sinal: (id) => { const s = sinais.get(Number(id)) || null; sinais.delete(Number(id)); return s; },
  ligar, desligar, publicar, boasVindas,
  aoProgresso: (obra) => { mostrarAoVivo(obra).catch(() => {}); },
  aoFim: async (obra) => {
    const viu = await mostrarAoVivo(obra, true).catch(() => false);
    L.info(`obra ${obra.id} (${obra.guild_id}) terminou: ${obra.status}, ${obra.avisos?.length || 0} avisos`);
    if (viu) return;
    // a tela já expirou: avisa por mensagem direta quem pediu a obra
    const user = cliente ? await cliente.users.fetch(obra.user_id).catch(() => null) : null;
    if (user) await dc.dm(user, kit.msg(kit.painel('arquiteto', [kit.texto(`### 🏗️ Arquiteto • ${STATUS[obra.status]?.rotulo || obra.status}\nA obra de **${obra.planta?.faccao || 'sua facção'}** terminou. Use \`/arquiteto\` no servidor para ver os detalhes${obra.avisos?.length ? ` e os ${obra.avisos.length} avisos` : ''}.`)])));
  },
  log: L,
};

let cliente = null;
let retomado = false;
function garantir(client) {
  if (cliente) return;
  cliente = client;
  pedreiro.configurar(client, adaptador);
}

// ---------------------------------------------------------------- iniciar a obra
async function comecar(ctx) {
  const r = await rascunhoDe(ctx);
  if (!r) return ctx.atualizar(await inicio(ctx));
  const a = await analisar(ctx, r);
  if (a.problemas.length || faltaPerm(ctx.guild).length || await repo.ativaDoServidor(ctx.gid)) return ctx.atualizar(await construirTela(ctx, r));
  garantir(ctx.client);
  const obra = await repo.criarObra({ gid: ctx.gid, uid: ctx.uid, modo: a.planta.modo, planta: a.planta, acoes: a.dif.acoes });
  await cfgRepo.auditar(ctx.gid, ctx.uid, 'arquiteto.obra', `obra ${obra.id} modo ${obra.modo} • ${a.dif.acoes.length} passos`).catch(() => {});
  lembrarTela(obra.id, ctx.i);
  pedreiro.agendar(obra.id);
  return ctx.atualizar(telaObra(obra));
}

async function obraDoServidor(ctx, id) {
  const o = await repo.obra(id);
  return o && o.guild_id === ctx.gid ? o : null;
}

// ---------------------------------------------------------------- rotas
// atualiza o rascunho e mostra uma tela
async function mudar(ctx, fn, tela = 'estudio', extra) {
  const r = (await rascunhoDe(ctx)) || (await novoRascunho(ctx, 'crime'));
  const nota = await fn(r);
  await guardar(ctx, r);
  const rr = P.normalizarRascunho(r);
  if (tela === 'fino') return ctx.atualizar(await fino(ctx, rr));
  if (tela === 'canais') return ctx.atualizar(canaisTela(rr, extra));
  return ctx.atualizar(await estudio(ctx, rr, { nota: typeof nota === 'string' ? nota : undefined }));
}

const comRascunho = (fn) => async (ctx, args) => {
  const r = await rascunhoDe(ctx);
  if (!r) return ctx.atualizar(await inicio(ctx));
  return fn(ctx, r, args);
};

const rotas = {
  inicio: { run: async (ctx) => ctx.atualizar(await inicio(ctx)) },
  estudio: { run: comRascunho(async (ctx, r) => ctx.atualizar(await estudio(ctx, r))) },

  // caminho 1: modelo pronto
  modelo: { run: async (ctx) => {
    const tipo = ctx.valores[0];
    const antigo = await rascunhoDe(ctx);
    const r = await novoRascunho(ctx, tipo);
    if (antigo) { r.estilo = antigo.estilo; r.faccao = antigo.faccao || r.faccao; r.modo = antigo.modo; }
    await guardar(ctx, r);
    return ctx.atualizar(await estudio(ctx, P.normalizarRascunho(r)));
  } },

  // caminho 2a: descrever
  descrever: { abreModal: true, run: (ctx) => ctx.modal(kit.modal({ id: 'arquiteto:descrever_ok', titulo: 'Descreva sua organização', campos: [
    kit.campoTexto({ id: 'texto', rotulo: 'Como é a sua facção?', longo: true, max: 1000, min: 10,
      placeholder: 'Ex.: facção do crime chamada Tropa do Norte, uns 40 membros, quero ficha, ponto, farm e tribunal' }),
    kit.campoTexto({ id: 'nome', rotulo: 'Nome da facção (opcional)', obrigatorio: false, max: 40 }),
  ] })) },
  descrever_ok: { run: async (ctx) => {
    const ent = P.entender(ctx.campo('texto'));
    const r = await novoRascunho(ctx, ent.tipo || 'crime');
    if (ent.tamanho) r.tamanho = ent.tamanho;
    if (ent.modulos.length) r.modulos = [...new Set(ent.modulos)];
    const nome = ctx.campo('nome') || ent.faccao;
    if (nome) r.faccao = nome;
    await guardar(ctx, r);
    const entendi = ent.pistas.length ? `Entendi: ${ent.pistas.join(' • ')}.` : 'Não reconheci detalhes no texto; comecei pelo modelo de facção do crime.';
    return ctx.atualizar(await estudio(ctx, P.normalizarRascunho(r), { nota: `${entendi} Ajuste o que quiser abaixo.` }));
  } },

  // caminho 2b: personalizar
  perso: { abreModal: true, run: async (ctx) => {
    const r = (await rascunhoDe(ctx)) || (await novoRascunho(ctx, 'crime'));
    return ctx.modal(kit.modal({ id: 'arquiteto:perso_ok', titulo: 'Personalizar', campos: [
      kit.campoTexto({ id: 'nome', rotulo: 'Nome da facção', max: 40, valor: r.faccao, obrigatorio: false }),
      kit.campoEscolha({ id: 'tipo', rotulo: 'Tipo', opcoes: Object.entries(M.TIPOS).map(([k, t]) => ({ valor: k, rotulo: `${t.emoji} ${t.rotulo}`, padrao: k === r.tipo })) }),
      kit.campoEscolha({ id: 'tamanho', rotulo: 'Tamanho', opcoes: Object.entries(M.TAMANHOS).map(([k, t]) => ({ valor: k, rotulo: t.rotulo, padrao: k === r.tamanho })) }),
      kit.campoEscolha({ id: 'estilo', rotulo: 'Estilo dos nomes', opcoes: Object.entries(E.ESTILOS_PRONTOS).map(([k, p]) => ({ valor: k, rotulo: p.rotulo, descricao: exemploEstilo({ ...p, preset: k }), padrao: k === r.estilo.preset || (r.estilo.preset === 'personalizado' && k === 'classico') })) }),
      kit.campoEscolha({ id: 'modo', rotulo: 'O que fazer com o que já existe', opcoes: Object.entries(MODOS).map(([k, m]) => ({ valor: k, rotulo: m.rotulo, descricao: m.d, padrao: k === r.modo })) }),
    ] }));
  } },
  perso_ok: { run: async (ctx) => {
    const antigo = await rascunhoDe(ctx);
    const tipo = ctx.escolha('tipo') || 'crime';
    const r = antigo && antigo.tipo === tipo ? antigo : await novoRascunho(ctx, tipo);
    const nome = ctx.campo('nome'); if (nome) r.faccao = nome;
    r.tamanho = ctx.escolha('tamanho') || r.tamanho;
    const est = ctx.escolha('estilo');
    if (est && E.ESTILOS_PRONTOS[est]) r.estilo = { ...E.ESTILOS_PRONTOS[est], preset: est, emojiDepois: false };
    r.modo = ctx.escolha('modo') || r.modo;
    await guardar(ctx, r);
    return ctx.atualizar(await estudio(ctx, P.normalizarRascunho(r)));
  } },

  // estúdio
  tipo: { run: (ctx) => mudar(ctx, (r) => {
    const novo = ctx.valores[0];
    if (!M.TIPOS[novo] || novo === r.tipo) return;
    const velho = M.TIPOS[r.tipo];
    if (JSON.stringify(r.hierarquia) === JSON.stringify(velho.hierarquia)) r.hierarquia = [...M.TIPOS[novo].hierarquia];
    if (r.acesso.membro === velho.acesso.membro) r.acesso.membro = M.TIPOS[novo].acesso.membro;
    if (r.acesso.lideranca === velho.acesso.lideranca) r.acesso.lideranca = M.TIPOS[novo].acesso.lideranca;
    r.tipo = novo;
  }) },
  preset: { run: (ctx) => mudar(ctx, (r) => {
    const v = ctx.valores[0];
    if (E.ESTILOS_PRONTOS[v]) r.estilo = { ...E.ESTILOS_PRONTOS[v], preset: v, emojiDepois: false };
  }) },
  modo: { run: (ctx) => mudar(ctx, (r) => { if (MODOS[ctx.valores[0]]) r.modo = ctx.valores[0]; }) },
  recomecar: { run: async (ctx) => { await repo.apagarRascunho(ctx.gid); return ctx.atualizar(await inicio(ctx)); } },
  quem: { run: comRascunho(async (ctx, r) => {
    const { planta } = await analisar(ctx, r);
    const txt = previa.quemVe(planta);
    const partes = txt.match(/[\s\S]{1,3800}(?=\n|$)/g) || [txt];
    return ctx.responder(kit.msg(kit.painel('arquiteto', [
      kit.texto(`# 👁️ Quem vê o quê\n-# **${planta.cargos.find(c => c.chave === 'membro')?.nome}** = membros aprovados • **${planta.cargos.find(c => c.chave === 'lideranca')?.nome}** = liderança. Administradores veem tudo.`),
      ...partes.slice(0, 2).map(p => kit.texto(p)),
    ]), { efemero: true }));
  }) },

  // facção e cargos
  faccao: { abreModal: true, run: async (ctx) => {
    const r = (await rascunhoDe(ctx)) || (await novoRascunho(ctx, 'crime'));
    return ctx.modal(kit.modal({ id: 'arquiteto:faccao_ok', titulo: 'Facção e cargos', campos: [
      kit.campoTexto({ id: 'nome', rotulo: 'Nome da facção', max: 40, valor: r.faccao, obrigatorio: false }),
      kit.campoTexto({ id: 'hier', rotulo: 'Hierarquia (um cargo por linha, do topo)', longo: true, max: 600, valor: r.hierarquia.join('\n'), descricao: `Até ${P.LIMITES.hierarquia} cargos. O primeiro é o mais alto.` }),
      kit.campoTexto({ id: 'membro', rotulo: 'Cargo que todo membro aprovado recebe', max: 40, valor: r.acesso.membro, descricao: 'Abre os canais da facção.' }),
      kit.campoTexto({ id: 'lider', rotulo: 'Cargo da liderança', max: 40, valor: r.acesso.lideranca, descricao: 'Abre os canais da liderança e o tribunal.' }),
      kit.campoEscolha({ id: 'tamanho', rotulo: 'Tamanho', opcoes: Object.entries(M.TAMANHOS).map(([k, t]) => ({ valor: k, rotulo: t.rotulo, padrao: k === r.tamanho })) }),
    ] }));
  } },
  faccao_ok: { run: (ctx) => mudar(ctx, (r) => {
    r.faccao = ctx.campo('nome');
    const h = ctx.campo('hier').split('\n').map(s => s.trim()).filter(Boolean);
    if (h.length) r.hierarquia = h.slice(0, P.LIMITES.hierarquia);
    r.acesso = { membro: ctx.campo('membro') || r.acesso.membro, lideranca: ctx.campo('lider') || r.acesso.lideranca };
    r.tamanho = ctx.escolha('tamanho') || r.tamanho;
    if (h.length > P.LIMITES.hierarquia) return `A hierarquia aceita até ${P.LIMITES.hierarquia} cargos; usei os ${P.LIMITES.hierarquia} primeiros.`;
  }) },

  // módulos
  modulos: { abreModal: true, run: async (ctx) => {
    const r = (await rascunhoDe(ctx)) || (await novoRascunho(ctx, 'crime'));
    const premium = await ctx.premium();
    return ctx.modal(kit.modal({ id: 'arquiteto:modulos_ok', titulo: 'Módulos', campos: [
      kit.campoMarcar({ id: 'mods', rotulo: 'O que a facção vai usar', descricao: 'Cada módulo cria os canais dele e já sai configurado.',
        opcoes: Object.entries(M.MODULOS).map(([k, m]) => ({ valor: k, rotulo: `${m.rotulo}${m.premium ? (premium ? ' 💎' : ' 💎 Premium') : ''}`, descricao: m.descricao, padrao: r.modulos.includes(k) })) }),
    ] }));
  } },
  modulos_ok: { run: (ctx) => mudar(ctx, async (r) => {
    const escolhidos = ctx.marcados('mods').filter(m => M.MODULOS[m]);
    const premium = await ctx.premium();
    const bloqueados = premium ? [] : escolhidos.filter(m => M.MODULOS[m].premium);
    r.modulos = escolhidos.filter(m => !bloqueados.includes(m));
    if (bloqueados.length) return `${bloqueados.map(m => M.MODULOS[m].rotulo).join(', ')} ${bloqueados.length === 1 ? 'é' : 'são'} do Premium e ficaram de fora.`;
  }) },

  // ajuste fino
  fino: { run: comRascunho(async (ctx, r) => ctx.atualizar(await fino(ctx, r))) },
  f: { run: (ctx, [campo]) => mudar(ctx, (r) => {
    const item = FINO.find(x => x.campo === campo);
    const v = ctx.valores[0];
    if (!item || !Object.prototype.hasOwnProperty.call(item.mapa, v)) return;
    r.estilo = E.normalizar(item.aplicar ? item.aplicar(r.estilo, v) : { ...r.estilo, [campo]: v });
    r.estilo.preset = 'personalizado';
  }, 'fino') },
  cor: { abreModal: true, run: (ctx) => ctx.modal(kit.modal({ id: 'arquiteto:cor_ok', titulo: 'Cor única nos cargos', campos: [
    kit.campoTexto({ id: 'cor', rotulo: 'Cor em hexadecimal', min: 6, max: 7, placeholder: '#8B5CF6', descricao: 'Todos os cargos da hierarquia ficam com esta cor.' }),
  ] })) },
  cor_ok: { run: async (ctx) => {
    const c = ctx.campo('cor').replace('#', '');
    if (!/^[0-9a-f]{6}$/i.test(c)) return ctx.erro('Use uma cor no formato **#RRGGBB**, por exemplo `#8B5CF6`.');
    return mudar(ctx, (r) => { r.estilo = { ...r.estilo, paleta: `#${c.toUpperCase()}`, preset: 'personalizado' }; }, 'fino');
  } },

  // canais
  canais: { run: comRascunho(async (ctx, r) => ctx.atualizar(canaisTela(r))) },
  canal_cat: { run: comRascunho(async (ctx, r) => ctx.atualizar(canaisTela(r, ctx.valores[0]))) },
  canal: { abreModal: true, run: async (ctx, [cat]) => {
    const r = await rascunhoDe(ctx);
    if (!r) return ctx.atualizar(await inicio(ctx));
    const v = ctx.valores[0] || '';
    if (v.startsWith('volta:')) {
      const chave = v.slice(6);
      r.remover = r.remover.filter(k => k !== chave);
      await guardar(ctx, r);
      return ctx.atualizar(canaisTela(P.normalizarRascunho(r), cat));
    }
    const c = P.gerarPlanta(r).categorias.flatMap(x => x.canais).find(x => x.chave === v);
    if (!c) return ctx.atualizar(canaisTela(r, cat));
    const efeito = c.painel || c.liga ? 'Sem ele, o bot não liga essa parte sozinho.' : 'Dá para pôr de volta depois.';
    return ctx.modal(kit.modal({ id: `arquiteto:canal_ok:${cat}:${c.chave}`, titulo: `Canal ${c.base}`.slice(0, 45), campos: [
      kit.campoTexto({ id: 'nome', rotulo: 'Nome', max: 60, valor: c.base, descricao: 'Escreva normal: o estilo aplica emoji, fonte e separador.' }),
      kit.campoMarcar({ id: 'tirar', rotulo: c.extra ? 'Apagar este canal extra' : 'Tirar este canal da planta', descricao: efeito, opcoes: [{ valor: 'sim', rotulo: c.extra ? 'Apagar da planta' : 'Tirar da planta' }] }),
    ] }));
  } },
  canal_ok: { run: async (ctx, [cat, chave]) => mudar(ctx, (r) => {
    const tirar = ctx.marcados('tirar').includes('sim');
    const extra = r.extras.find(x => x.chave === chave);
    const nome = ctx.campo('nome');
    if (extra) {
      if (tirar) r.extras = r.extras.filter(x => x !== extra);
      else if (nome) extra.nome = nome;
      return;
    }
    if (tirar) { if (!r.remover.includes(chave)) r.remover.push(chave); return; }
    const padrao = P.gerarPlanta({ ...r, renomear: { ...r.renomear, [chave]: undefined } }).categorias.flatMap(x => x.canais).find(x => x.chave === chave)?.base;
    if (!nome || nome === padrao) delete r.renomear[chave]; else r.renomear[chave] = nome;
  }, 'canais', cat) },
  catnome: { abreModal: true, run: async (ctx, [cat]) => {
    const r = await rascunhoDe(ctx);
    const c = r && P.gerarPlanta(r).categorias.find(x => x.chave === cat);
    if (!c) return ctx.atualizar(await inicio(ctx));
    return ctx.modal(kit.modal({ id: `arquiteto:catnome_ok:${cat}`, titulo: 'Renomear categoria', campos: [
      kit.campoTexto({ id: 'nome', rotulo: 'Nome da categoria', max: 40, valor: c.base, descricao: 'Fica em maiúsculas e com a moldura do estilo.' }),
    ] }));
  } },
  catnome_ok: { run: (ctx, [cat]) => mudar(ctx, (r) => {
    const nome = ctx.campo('nome');
    if (nome) r.renomear[`cat:${cat}`] = nome; else delete r.renomear[`cat:${cat}`];
  }, 'canais', cat) },
  add: { abreModal: true, run: async (ctx, [tipo]) => {
    const r = await rascunhoDe(ctx);
    if (!r) return ctx.atualizar(await inicio(ctx));
    if (r.extras.length >= P.LIMITES.extras) return ctx.erro(`Dá para adicionar até ${P.LIMITES.extras} canais extras.`);
    const cats = P.gerarPlanta(r).categorias;
    return ctx.modal(kit.modal({ id: `arquiteto:add_ok:${tipo === 'voz' ? 'voz' : 'texto'}`, titulo: tipo === 'voz' ? 'Novo canal de voz' : 'Novo canal de texto', campos: [
      kit.campoTexto({ id: 'nome', rotulo: 'Nome do canal', max: 60, placeholder: tipo === 'voz' ? 'ex.: sala de ação' : 'ex.: anúncios de venda' }),
      kit.campoEscolha({ id: 'cat', rotulo: 'Em qual categoria', opcoes: cats.slice(0, 10).map((c, i) => ({ valor: c.chave, rotulo: c.base, padrao: i === Math.min(2, cats.length - 1) })) }),
    ] }));
  } },
  add_ok: { run: (ctx, [tipo]) => mudar(ctx, (r) => {
    const nome = ctx.campo('nome');
    const cat = ctx.escolha('cat');
    if (!nome || !cat || r.extras.length >= P.LIMITES.extras) return;
    const n = Math.max(0, ...r.extras.map(x => Number(String(x.chave).slice(1)) || 0)) + 1;
    r.extras.push({ chave: `x${n}`, cat, nome, tipo: tipo === 'voz' ? 'voz' : 'texto' });
  }, 'canais', ctx.escolha('cat')) },
  vozes: { abreModal: true, run: async (ctx) => {
    const r = await rascunhoDe(ctx);
    return ctx.modal(kit.modal({ id: 'arquiteto:vozes_ok', titulo: 'Salas de rádio', campos: [
      kit.campoTexto({ id: 'n', rotulo: 'Quantas salas de voz para a facção (0 a 10)', max: 2, valor: String(r?.vozes ?? M.TAMANHOS[r?.tamanho || 'm'].vozes) }),
    ] }));
  } },
  vozes_ok: { run: (ctx) => mudar(ctx, (r) => {
    const n = Number(ctx.campo('n'));
    if (Number.isFinite(n)) r.vozes = Math.max(0, Math.min(10, Math.round(n)));
  }, 'canais', 'faccao') },
  canais_reset: { run: (ctx) => mudar(ctx, (r) => { r.renomear = {}; r.remover = []; r.extras = []; r.vozes = null; }, 'canais') },

  // construir
  construir: { run: comRascunho(async (ctx, r) => ctx.atualizar(await construirTela(ctx, r))) },
  confirmar: { run: (ctx) => comecar(ctx) },
  zero: { abreModal: true, run: (ctx) => ctx.modal(kit.modal({ id: 'arquiteto:zero_ok', titulo: 'Começar do zero', campos: [
    kit.campoTexto({ id: 'ok', rotulo: 'Digite ZERO para confirmar', max: 10, descricao: 'Os canais antigos vão para o ARQUIVO escondido. Dá para desfazer por 7 dias.' }),
  ] })) },
  zero_ok: { run: async (ctx) => {
    if (ctx.campo('ok').toUpperCase() !== 'ZERO') return ctx.erro('Confirmação diferente de **ZERO**. Nada foi feito.');
    return comecar(ctx);
  } },

  // obra
  obra: { run: async (ctx, [id]) => {
    const o = await obraDoServidor(ctx, id);
    if (!o) return ctx.atualizar(await inicio(ctx));
    lembrarTela(o.id, ctx.i);
    return ctx.atualizar(telaObra(o));
  } },
  pausar: { run: async (ctx, [id]) => {
    const o = await obraDoServidor(ctx, id);
    if (!o) return ctx.atualizar(await inicio(ctx));
    if (['fila', 'rodando'].includes(o.status)) {
      garantir(ctx.client);
      if (pedreiro.emAndamento.has(o.id) || pedreiro.posicao(o.id) > 0) sinais.set(o.id, 'pausar');
      else { await repo.atualizar(o.id, { status: 'pausada' }); o.status = 'pausada'; }
    }
    lembrarTela(o.id, ctx.i);
    // o pedreiro pausa ao fim do passo atual e a tela se atualiza sozinha
    return ctx.atualizar(telaObra(o.status === 'pausada' ? o : { ...o, status: 'pausada' }));
  } },
  continuar: { run: async (ctx, [id]) => {
    const o = await obraDoServidor(ctx, id);
    if (o?.status === 'pausada') {
      garantir(ctx.client);
      await repo.atualizar(o.id, { status: 'rodando' }); o.status = 'rodando';
      pedreiro.agendar(o.id);
    }
    lembrarTela(id, ctx.i);
    return ctx.atualizar(telaObra(o || await repo.obra(id)));
  } },
  cancelar: { run: async (ctx, [id]) => {
    const o = await obraDoServidor(ctx, id);
    if (!o) return ctx.atualizar(await inicio(ctx));
    garantir(ctx.client);
    if (['fila', 'rodando'].includes(o.status) && (pedreiro.emAndamento.has(o.id) || pedreiro.posicao(o.id) > 0)) sinais.set(o.id, 'cancelar');
    else if (['fila', 'rodando', 'pausada'].includes(o.status)) { await repo.atualizar(o.id, { status: 'desfazendo' }); o.status = 'desfazendo'; pedreiro.agendar(o.id); }
    lembrarTela(o.id, ctx.i);
    return ctx.atualizar(telaObra({ ...o, status: o.status === 'rodando' || o.status === 'fila' ? 'desfazendo' : o.status }));
  } },
  desfazer: { abreModal: true, run: async (ctx, [id]) => {
    const o = await obraDoServidor(ctx, id);
    if (!o || !podeDesfazer(o)) return ctx.atualizar(o ? telaObra(o) : await inicio(ctx));
    return ctx.modal(kit.modal({ id: `arquiteto:desfazer_ok:${o.id}`, titulo: 'Desfazer a obra', campos: [
      kit.campoTexto({ id: 'ok', rotulo: 'Digite DESFAZER para confirmar', max: 10, descricao: 'Apaga só o que a obra criou e devolve o resto como estava. Mensagens novas nesses canais se perdem.' }),
    ] }));
  } },
  desfazer_ok: { run: async (ctx, [id]) => {
    if (ctx.campo('ok').toUpperCase() !== 'DESFAZER') return ctx.erro('Confirmação diferente de **DESFAZER**. Nada foi feito.');
    const o = await obraDoServidor(ctx, id);
    if (!o || !podeDesfazer(o)) return ctx.erro('Esta obra não pode mais ser desfeita.');
    if (faltaPerm(ctx.guild).length) return ctx.erro(`O bot precisa de **${faltaPerm(ctx.guild).join('**, **')}** para desfazer.`);
    garantir(ctx.client);
    await repo.atualizar(o.id, { status: 'desfazendo' }); o.status = 'desfazendo';
    await cfgRepo.auditar(ctx.gid, ctx.uid, 'arquiteto.desfazer', `obra ${o.id}`).catch(() => {});
    lembrarTela(o.id, ctx.i);
    pedreiro.agendar(o.id);
    return ctx.atualizar(telaObra(o));
  } },
  lider: { run: async (ctx, [id]) => {
    const o = await obraDoServidor(ctx, id);
    if (!o || o.status !== 'concluida') return ctx.erro('A obra não está pronta.');
    const ids = o.ids || {};
    const cargos = ['cargo:rank1', 'cargo:lideranca', 'cargo:membro'].map(k => ids[k]).map(r => ctx.guild.roles.cache.get(r)).filter(r => r?.editable);
    if (!cargos.length) return ctx.erro('Não consegui dar os cargos: eles sumiram ou estão acima do cargo do bot.');
    const ok = await ctx.membro.roles.add(cargos, 'KodaFive • Arquiteto').then(() => true).catch(() => false);
    return ok ? ctx.ok(`Você recebeu ${cargos.map(r => `<@&${r.id}>`).join(', ')}.`) : ctx.erro('O Discord recusou. Confira se o cargo do bot está acima desses cargos.');
  } },
};

module.exports = {
  nome: 'arquiteto',
  painel: inicio,
  comandos: [{
    perm: 'admin',
    dados: new SlashCommandBuilder().setName('arquiteto').setDescription('Monta canais, cargos e permissões da facção com prévia (dá para desfazer).')
      .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild).setContexts(InteractionContextType.Guild),
    run: async (ctx) => ctx.responder(await inicio(ctx)),
  }],
  rotas,
  agendas: [{
    nome: 'arquiteto-retomar', cada: 1,
    // depois de um reinício, continua as obras que ficaram no meio (uma vez só)
    run: async (client) => { if (retomado) return; retomado = true; garantir(client); await pedreiro.retomar(); },
  }],
  // para testes
  _interno: { analisar, estudio, fino, canaisTela, construirTela, telaObra, adaptador, garantir, sinais, ligar, desligar },
};
