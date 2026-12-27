// Divulgação do KodaFive (só dev): o card de "adicione grátis" e o anúncio da volta, ambos com o botão de convite.
// Pode ser mandado por /divulgar ou pelo painel /dev › Divulgação, para o canal atual ou para outro.
const fs = require('fs');
const path = require('path');
const { SlashCommandBuilder, InteractionContextType } = require('discord.js');
const kit = require('../ui/kit');
const T = require('../ui/theme');
const dc = require('../core/discord');
const { linkConvite } = require('../core/permbot');
const { env } = require('../core/env');
const { log } = require('../core/log');

const L = log('divulgar');
const ARTE = path.join(__dirname, '..', '..', 'assets', 'divulgacao', 'kodafive-divulga.jpg');
const APP_ID_PADRAO = '1530105436479557742';

// Link de convite: INVITE_URL no .env manda; senão monta com o ID do próprio bot e só as permissões usadas
function convite(client) {
  if (env.inviteUrl) return env.inviteUrl;
  return linkConvite(env.appId || client?.application?.id || APP_ID_PADRAO);
}

const NOMES = { card: 'card "adicione grátis"', volta: 'anúncio da volta (marca @everyone ao enviar)', novidades: 'novidades da versão atual' };
const tipoValido = (t) => (Object.hasOwn(NOMES, t) ? t : 'card');

// Anúncio da atualização: a versão mais nova de src/data/novidades.js, em imagem e em texto. Não marca ninguém.
async function cardNovidades(client) {
  const novidades = require('./novidades');
  const todas = require('../data/novidades');
  const v = todas[0];
  const png = await require('../ui/novidadesImg').gerar(v, { pagina: 1, total: todas.length, atual: true })
    .catch((e) => { L.warn('imagem das novidades falhou', e.message); return null; });
  const msg = kit.msg(kit.painel('novidades', [
    png ? kit.galeria('attachment://novidades.jpg') : null,
    kit.texto(novidades.emTexto(v)),
    kit.sep(),
    kit.linha(
      kit.botao({ url: convite(client), rotulo: 'Adicionar o KodaFive', emoji: { name: '➕' } }),
      kit.botao({ url: T.MARCA.site, rotulo: 'Reportar um problema', emoji: { name: '💬' } }),
    ),
    kit.texto(`-# ${T.MARCA.assinatura} • use /novidades para ver todas as atualizações`),
  ]));
  if (png) msg.files = [{ attachment: png, name: 'novidades.jpg' }];
  return msg;
}

// A mensagem pública. tipo 'card' = "adicione grátis"; 'volta' = anúncio da volta (marca @everyone).
async function card(client, tipo = 'card') {
  if (tipo === 'novidades') return cardNovidades(client);
  const arte = await fs.promises.readFile(ARTE).catch(() => null);
  const e = (n) => T.e(n);
  const comunidade = env.comunidadeUrl;
  const botoes = kit.linha(
    kit.botao({ url: convite(client), rotulo: 'Adicionar grátis ao meu servidor', emoji: { name: '➕' } }),
    comunidade ? kit.botao({ url: comunidade, rotulo: 'Comunidade Koda Studios', emoji: { name: '💬' } }) : null,
  );
  const galeria = arte ? kit.galeria('attachment://kodafive-divulga.jpg') : null;
  const destaques = [
    `${e('rh')} **Recrutamento** com ficha e aprovação em 1 clique`,
    `${e('ponto')} **Bate-ponto ao vivo** em imagem, atualizando sozinho`,
    `${e('farm')} **Metas de farm** com pódio e vitrine do ciclo`,
    `${e('promocao')} **Promoção automática** por mérito, a liderança só aprova`,
    `${e('rede')} **Rede KodaFive**: avisa quando um traíra tenta entrar na sua facção`,
    `${e('boletim')} **Boletim semanal**, tribunal, alianças, expurgo e mais de 10 módulos`,
  ];
  let itens;
  if (tipo === 'volta') {
    itens = [
      galeria,
      kit.texto([
        '@everyone',
        '# ⚡ A KODA STUDIOS VOLTOU.',
        'Ficamos um tempo em silêncio. Mas **a gente nunca parou**.',
        '',
        'Enquanto isso, **reconstruímos tudo**: servidor novo, identidade nova e um bot que não existia, o **KodaFive 2.0**, feito do zero para quem toca facção de RP de verdade.',
      ].join('\n')),
      kit.sep(),
      kit.texto(['## 🔥 KodaFive 2.0: o bot mais completo pra sua facção', ...destaques, '', 'Tudo dentro do seu Discord. Sem planilha, sem ficha perdida no chat.'].join('\n')),
      kit.sep(),
      kit.texto([
        '## 🚀 E isso é só o começo',
        '**Vem muito mais por aí**: muitas atualizações, novos módulos e novidades sem parar.',
        '',
        '## 🛠️ Bots por encomenda',
        'Precisa de um bot **do seu jeito**, pra facção, comunidade, loja, o que for? A gente faz sob medida pro seu servidor. Chama a equipe no privado ou abre um ticket.',
      ].join('\n')),
      kit.sep(),
      botoes,
      kit.texto(`-# 💜 Obrigado por ter ficado com a gente. Chegamos de volta com tudo. • ${T.MARCA.assinatura} • depois de adicionar, use /kodafive`),
    ];
  } else {
    itens = [
      galeria,
      kit.texto([
        '# 🔥 KodaFive 2.0 — o bot mais completo pra sua facção',
        '**Adicione grátis** e deixe a facção em ordem em minutos. Sem planilha, sem bagunça, sem perder ficha no meio do chat.',
      ].join('\n')),
      kit.sep(),
      kit.texto(destaques.join('\n')),
      kit.sep(),
      botoes,
      kit.texto(`-# ${T.MARCA.assinatura} • depois de adicionar, use /kodafive`),
    ];
  }
  const msg = kit.msg(kit.painel(null, itens, { cor: T.MARCA.cor }));
  if (tipo === 'volta') msg.allowed_mentions = { parse: ['everyone'] };
  if (arte) msg.files = [{ attachment: arte, name: 'kodafive-divulga.jpg' }];
  return msg;
}

// Painel do dev: prévia da mensagem + escolha do canal de destino
async function painel(ctx, resultado, tipo = 'card') {
  const c = await card(ctx.client, tipo);
  const status = resultado ? kit.texto(resultado.ok
    ? `✅ Enviado em <#${resultado.canal}>.`
    : `⛔ Não consegui enviar em <#${resultado.canal}>: confira se o bot vê o canal, pode enviar mensagens, anexar arquivos${tipo === 'volta' ? ' e mencionar @everyone' : ''}.`) : null;
  const titulo = NOMES[tipo];
  const controles = kit.painel('dev', [
    kit.texto(`## 📣 Divulgação • ${titulo}\nÉ assim que chega no canal (prévia acima, o botão já funciona; aqui ninguém é marcado).\n-# Link: ${convite(ctx.client)}`),
    status,
    kit.linha(kit.menuCanal({ id: `divulgar:canal:${tipo}`, placeholder: 'Enviar em outro canal…' })),
    kit.linha(
      kit.botao({ id: `divulgar:aqui:${tipo}`, rotulo: 'Enviar neste canal', estilo: 'primario', emoji: { name: '📣' } }),
      ...[['card', 'Ver o card'], ['volta', 'Ver o anúncio da volta'], ['novidades', 'Ver as novidades']].filter(([t]) => t !== tipo)
        .map(([t, rotulo]) => kit.botao({ id: `divulgar:inicio:${t}`, rotulo, emoji: { name: '🔁' } })),
      kit.botao({ id: 'dev:inicio', rotulo: 'Voltar ao painel', emoji: 'voltar' }),
    ),
  ]);
  // a prévia efêmera nunca marca ninguém
  return { ...c, allowed_mentions: { parse: [] }, flags: kit.FLAG_V2 | kit.FLAG_EFEMERO, components: [...c.components, controles] };
}

async function enviar(ctx, canalId, tipo = 'card') {
  await ctx.adiar();
  const m = await dc.enviar(ctx.client, canalId, await card(ctx.client, tipo));
  if (!m) L.warn(`divulgação (${tipo}) falhou em ${canalId}`);
  else L.info(`divulgação (${tipo}) enviada em ${canalId} por ${ctx.uid}`);
  return ctx.atualizar(await painel(ctx, { ok: !!m, canal: canalId }, tipo));
}

module.exports = {
  nome: 'divulgar',
  card, convite,
  comandos: [{
    perm: 'dev',
    dados: new SlashCommandBuilder().setName('divulgar').setDescription('Divulgação do KodaFive: prévia e envio do card, das novidades ou do anúncio da volta.')
      .setContexts(InteractionContextType.Guild)
      .addStringOption(o => o.setName('tipo').setDescription('Qual mensagem').addChoices(
        { name: 'Card "adicione grátis"', value: 'card' },
        { name: 'Novidades da versão atual', value: 'novidades' },
        { name: 'Anúncio da volta (@everyone)', value: 'volta' })),
    run: async (ctx) => ctx.responder(await painel(ctx, null, tipoValido(ctx.i.options?.getString?.('tipo')))),
  }],
  rotas: {
    inicio: { perm: 'dev', run: async (ctx, [t]) => ctx.atualizar(await painel(ctx, null, tipoValido(t))) },
    aqui: { perm: 'dev', run: (ctx, [t]) => enviar(ctx, ctx.i.channelId, tipoValido(t)) },
    canal: { perm: 'dev', run: (ctx, [t]) => enviar(ctx, ctx.valores[0], tipoValido(t)) },
  },
};
