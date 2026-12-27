// Novidades: o changelog público do bot, em imagem grande (src/data/novidades.js + src/ui/novidadesImg.js).
// Abre por /novidades (qualquer membro), pelo botão na Central e pelo /ajuda. Como os textos vêm do código,
// toda atualização publicada aparece na hora em todos os servidores.
const { SlashCommandBuilder, InteractionContextType } = require('discord.js');
const kit = require('../ui/kit');
const T = require('../ui/theme');
const img = require('../ui/novidadesImg');
const { log } = require('../core/log');

const L = log('novidades');
const lista = () => require('../data/novidades');
const atual = () => lista()[0];

function contagem(v) {
  const n = (t) => v.itens.filter(i => i.tipo === t).length;
  return [
    n('novo') && `${n('novo')} ${n('novo') > 1 ? 'novidades' : 'novidade'}`,
    n('melhoria') && `${n('melhoria')} ${n('melhoria') > 1 ? 'melhorias' : 'melhoria'}`,
    n('correcao') && `${n('correcao')} ${n('correcao') > 1 ? 'correções' : 'correção'}`,
  ].filter(Boolean).join(' • ');
}

// Sem imagem (fila de desenhos cheia, erro): a mesma informação em texto
function emTexto(v) {
  const sec = (tipo, titulo) => {
    const it = v.itens.filter(i => i.tipo === tipo);
    return it.length ? `### ${titulo}\n${it.map(i => `${T.MODULOS[i.modulo]?.e || '•'} ${i.texto}${i.premium ? ' *(Premium)*' : ''}`).join('\n')}` : null;
  };
  return [
    `# 📣 v${v.versao} • ${v.titulo}`,
    `-# ${img.dataLonga(v.data)}`,
    v.resumo,
    sec('novo', 'Novidades'), sec('melhoria', 'Melhorias'), sec('correcao', 'Correções'),
  ].filter(Boolean).join('\n');
}

// origem: 'qg' (veio da Central: mostra Voltar) | 'ajuda' | '' (comando)
async function tela(indice = 0, origem = '') {
  const todas = lista();
  const i = Math.min(Math.max(Number(indice) || 0, 0), todas.length - 1);
  const v = todas[i];
  let png = null;
  try { png = await img.gerar(v, { pagina: i + 1, total: todas.length, atual: i === 0 }); } catch (e) { L.warn('imagem do changelog falhou', e.message); }

  const opcoes = todas.slice(0, 25).map((x, n) => ({
    rotulo: `v${x.versao} • ${x.titulo}`.slice(0, 100),
    valor: String(n),
    descricao: `${img.dataLonga(x.data)}${n === 0 ? ' • versão atual' : ''}`.slice(0, 100),
    padrao: n === i,
  }));
  const voltar = origem === 'qg' ? kit.botao({ id: 'qg:home', rotulo: 'Central', emoji: 'voltar' })
    : origem === 'ajuda' ? kit.botao({ id: 'novidades:ajuda', rotulo: 'Ajuda', emoji: 'voltar' }) : null;

  const itens = [
    png ? kit.galeria('attachment://novidades.jpg') : kit.texto(emTexto(v)),
    kit.texto(`-# ${i === 0 ? '🟢 Versão atual' : `Versão anterior (${i} de ${todas.length - 1})`} • ${contagem(v)}`),
    kit.sep(),
    todas.length > 1 ? kit.linha(kit.menu({ id: `novidades:versao:${origem}`, placeholder: 'Ver outra atualização…', opcoes })) : null,
    kit.linha(...[
      kit.botao({ id: `novidades:ver:${i - 1}:${origem}`, rotulo: 'Mais nova', emoji: { name: '◀️' }, desativado: i <= 0 }),
      kit.botao({ id: `novidades:ver:${i + 1}:${origem}`, rotulo: 'Mais antiga', emoji: { name: '▶️' }, desativado: i >= todas.length - 1 }),
      voltar,
      kit.botao({ url: T.MARCA.site, rotulo: 'Sugerir melhoria', emoji: { name: '💬' } }),
    ].filter(Boolean)),
    kit.rodape(`v${v.versao}`),
  ];
  return { ...kit.msg(kit.painel('novidades', itens), { efemero: true }), ...(png ? { files: [{ attachment: png, name: 'novidades.jpg' }] } : {}) };
}

module.exports = {
  nome: 'novidades',
  tela, atual, contagem, emTexto,
  comandos: [{
    perm: 'publico',
    adiar: 'reply', // a primeira imagem de cada versão é desenhada na hora
    dados: new SlashCommandBuilder().setName('novidades').setDescription('O que mudou no KodaFive: todas as atualizações. / Changelog.')
      .setContexts(InteractionContextType.Guild),
    run: async (ctx) => ctx.responder(await tela(0)),
  }],
  rotas: {
    ver: { perm: 'publico', adiar: true, run: async (ctx, [n, origem]) => ctx.atualizar(await tela(n, origem || '')) },
    versao: { perm: 'publico', adiar: true, run: async (ctx, [origem]) => ctx.atualizar(await tela(ctx.valores[0], origem || '')) },
    ajuda: { perm: 'publico', run: async (ctx) => ctx.atualizar(require('./qg').ajuda()) },
  },
};
