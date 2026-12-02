// Identidade por servidor (Premium): nome, foto, banner e bio do bot só neste servidor.
// O Discord guarda tudo no perfil do bot dentro do servidor; aqui só editamos e mostramos.
const kit = require('../ui/kit');
const { topoVivo } = require('../ui/topo');
const nav = require('../ui/nav');
const cfgRepo = require('../repo/config');
const { criarCache } = require('../core/cache');
const { log } = require('../core/log');

const L = log('identidade');
const espera = criarCache({ ttl: 30_000, max: 5000 }); // o Discord limita trocas seguidas de perfil
const TIPOS = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp']);
const MAX_IMG = 8_000_000;

async function euMesmo(ctx) {
  return ctx.guild.members.me || (await ctx.guild.members.fetchMe().catch(() => null));
}

async function baixar(arq) {
  const r = await fetch(arq.url, { signal: AbortSignal.timeout(15_000) });
  if (!r.ok) throw new Error('download');
  return Buffer.from(await r.arrayBuffer());
}

function validarImagem(arq, nome) {
  if (!arq) return null;
  if (!TIPOS.has((arq.contentType || '').split(';')[0])) return `${nome}: envie uma imagem PNG, JPG, GIF ou WebP.`;
  if (arq.size > MAX_IMG) return `${nome}: imagem grande demais (máximo 8 MB).`;
  return null;
}

async function painel(ctx) {
  const eu = await euMesmo(ctx);
  const nick = eu?.nickname || null;
  const avatar = eu?.avatarURL?.() || null;
  const banner = eu?.bannerURL?.() || null;
  const t = await topoVivo(ctx.guild, 'identidade', {
    titulo: 'Identidade do Bot', sub: 'Dê ao KodaFive a cara da sua facção: nome, foto, banner e bio só neste servidor.',
    kpis: [
      { rotulo: 'Nome aqui', valor: nick || 'Padrão', tom: nick ? 'ok' : null },
      { rotulo: 'Foto', valor: avatar ? 'Própria' : 'Padrão', tom: avatar ? 'ok' : null },
      { rotulo: 'Banner', valor: banner ? 'Próprio' : 'Padrão', tom: banner ? 'ok' : null },
    ],
  });
  const itens = [
    ...t.itens,
    kit.sep(),
    kit.texto([
      kit.campo('Como o bot aparece aqui', `**${nick || eu?.displayName || 'KodaFive'}**`),
      '-# Só muda neste servidor. Em outros servidores o KodaFive continua com a identidade dele.',
    ].join('\n')),
    banner ? kit.galeria(banner) : null,
    kit.sep(),
    kit.texto('✨ Dica: a foto quadrada (512×512) e o banner largo (960×540) ficam melhores. O Discord pode levar alguns segundos para mostrar a troca.'),
    kit.sep(),
    nav.voltar([
      kit.botao({ id: 'identidade:editar', rotulo: 'Editar identidade', estilo: 'sucesso', emoji: 'editar' }),
      kit.botao({ id: 'identidade:restaurar', rotulo: 'Restaurar padrão', estilo: 'perigo', emoji: 'remover' }),
    ]),
  ];
  return { ...kit.msg(kit.painel('identidade', itens), { efemero: true }), ...t.anexo };
}

async function aplicar(ctx, dados, motivo) {
  if (espera.has(ctx.gid)) return ctx.erro('Aguarde alguns segundos antes de mudar de novo; o Discord limita trocas seguidas do perfil.', { titulo: 'Calma aí' });
  espera.set(ctx.gid, 1);
  try {
    await ctx.guild.members.editMe({ ...dados, reason: motivo });
  } catch (err) {
    L.warn(`editMe falhou em ${ctx.gid}: ${err.message}`);
    espera.delete(ctx.gid);
    return ctx.erro('O Discord recusou a mudança. Confira se o bot tem a permissão **Alterar apelido** e se a imagem não é grande demais.', { titulo: 'Não consegui aplicar' });
  }
  cfgRepo.auditar(ctx.gid, ctx.uid, 'identidade.editar', Object.keys(dados).join(','));
  return ctx.atualizar(await painel(ctx));
}

module.exports = {
  nome: 'identidade',
  painel,
  rotas: {
    editar: {
      perm: 'admin', vip: true, abreModal: true,
      run: async (ctx) => {
        const eu = await euMesmo(ctx);
        return ctx.modal(kit.modal({ id: 'identidade:salvar', titulo: 'Identidade do KodaFive', campos: [
          kit.campoTexto({ id: 'nome', rotulo: 'Nome do bot neste servidor', obrigatorio: false, max: 32, valor: eu?.nickname || '', placeholder: 'Ex.: Sentinela Norte' }),
          kit.campoTexto({ id: 'bio', rotulo: 'Bio (sobre o bot)', obrigatorio: false, longo: true, max: 190, placeholder: 'Ex.: Guardião oficial da Família Norte.' }),
          kit.campoArquivo({ id: 'avatar', rotulo: 'Foto de perfil', descricao: 'Opcional. Deixe vazio para manter a atual.', obrigatorio: false, tipos: 'image' }),
          kit.campoArquivo({ id: 'banner', rotulo: 'Banner', descricao: 'Opcional. Deixe vazio para manter o atual.', obrigatorio: false, tipos: 'image' }),
        ] }));
      },
    },
    salvar: {
      perm: 'admin', vip: true,
      run: async (ctx) => {
        const nome = ctx.campo('nome');
        const bio = ctx.campo('bio');
        const av = ctx.arquivos('avatar')[0];
        const bn = ctx.arquivos('banner')[0];
        const problema = validarImagem(av, 'Foto') || validarImagem(bn, 'Banner');
        if (problema) return ctx.erro(problema);
        const dados = {};
        if (nome) dados.nick = nome;
        if (bio) dados.bio = bio;
        try {
          if (av) dados.avatar = await baixar(av);
          if (bn) dados.banner = await baixar(bn);
        } catch { return ctx.erro('Não consegui baixar a imagem enviada. Tente de novo.'); }
        if (!Object.keys(dados).length) return ctx.atualizar(await painel(ctx));
        return aplicar(ctx, dados, `Identidade do bot alterada por ${ctx.uid}`);
      },
    },
    restaurar: {
      perm: 'admin', vip: true,
      run: (ctx) => aplicar(ctx, { nick: null, avatar: null, banner: null, bio: null }, `Identidade do bot restaurada por ${ctx.uid}`),
    },
  },
};
