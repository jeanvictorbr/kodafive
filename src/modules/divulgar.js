// Divulgação do KodaFive (só dev): o card de "adicione grátis" com a arte, os destaques e o botão de convite.
// Pode ser mandado por /divulgar ou pelo painel /dev › Divulgação, para o canal atual ou para outro.
const fs = require('fs');
const path = require('path');
const { SlashCommandBuilder, InteractionContextType } = require('discord.js');
const kit = require('../ui/kit');
const T = require('../ui/theme');
const dc = require('../core/discord');
const { env } = require('../core/env');
const { log } = require('../core/log');

const L = log('divulgar');
const ARTE = path.join(__dirname, '..', '..', 'assets', 'divulgacao', 'kodafive-divulga.jpg');
const APP_ID_PADRAO = '1530105436479557742';

// Link de convite: INVITE_URL no .env manda; senão monta com o ID do próprio bot (administrador, como combinado)
function convite(client) {
  if (env.inviteUrl) return env.inviteUrl;
  const id = env.appId || client?.application?.id || APP_ID_PADRAO;
  return `https://discord.com/oauth2/authorize?client_id=${id}&permissions=8&integration_type=0&scope=bot`;
}

// O card público. Devolve { components, flags, files } pronto para enviar.
async function card(client) {
  const arte = await fs.promises.readFile(ARTE).catch(() => null);
  const e = (n) => T.e(n);
  const comunidade = env.comunidadeUrl;
  const itens = [
    arte ? kit.galeria('attachment://kodafive-divulga.jpg') : null,
    kit.texto([
      `# 🔥 KodaFive 2.0 — o bot mais completo pra sua facção`,
      `**Adicione grátis** e deixe a facção em ordem em minutos. Sem planilha, sem bagunça, sem perder ficha no meio do chat.`,
    ].join('\n')),
    kit.sep(),
    kit.texto([
      `${e('rh')} **Recrutamento** com ficha e aprovação em 1 clique`,
      `${e('ponto')} **Bate-ponto ao vivo** em imagem, atualizando sozinho`,
      `${e('farm')} **Metas de farm** com pódio e vitrine do ciclo`,
      `${e('promocao')} **Promoção automática** por mérito, a liderança só aprova`,
      `${e('rede')} **Rede KodaFive**: avisa quando um traíra tenta entrar na sua facção`,
      `${e('boletim')} **Boletim semanal**, tribunal, alianças, expurgo e mais de 10 módulos`,
    ].join('\n')),
    kit.sep(),
    kit.linha(
      kit.botao({ url: convite(client), rotulo: 'Adicionar grátis ao meu servidor', emoji: { name: '➕' } }),
      comunidade ? kit.botao({ url: comunidade, rotulo: 'Comunidade Koda Studios', emoji: { name: '💬' } }) : null,
    ),
    kit.texto(`-# ${T.MARCA.assinatura} • depois de adicionar, use /kodafive`),
  ];
  const msg = kit.msg(kit.painel(null, itens, { cor: T.MARCA.cor }));
  if (arte) msg.files = [{ attachment: arte, name: 'kodafive-divulga.jpg' }];
  return msg;
}

// Painel do dev: prévia do card + escolha do canal de destino
async function painel(ctx, resultado) {
  const c = await card(ctx.client);
  const status = resultado ? kit.texto(resultado.ok
    ? `✅ Enviado em <#${resultado.canal}>.`
    : `⛔ Não consegui enviar em <#${resultado.canal}>: confira se o bot vê o canal e pode enviar mensagens e anexar arquivos.`) : null;
  const controles = kit.painel('dev', [
    kit.texto(`## 📣 Divulgação\nÉ assim que o card chega no canal (prévia acima, o botão já funciona).\n-# Link: ${convite(ctx.client)}`),
    status,
    kit.linha(kit.menuCanal({ id: 'divulgar:canal', placeholder: 'Enviar em outro canal…' })),
    kit.linha(
      kit.botao({ id: 'divulgar:aqui', rotulo: 'Enviar neste canal', estilo: 'primario', emoji: { name: '📣' } }),
      kit.botao({ id: 'dev:inicio', rotulo: 'Voltar ao painel', emoji: 'voltar' }),
    ),
  ]);
  return { ...c, flags: kit.FLAG_V2 | kit.FLAG_EFEMERO, components: [...c.components, controles] };
}

async function enviar(ctx, canalId) {
  await ctx.adiar();
  const m = await dc.enviar(ctx.client, canalId, await card(ctx.client));
  if (!m) L.warn(`divulgação falhou em ${canalId}`);
  else L.info(`divulgação enviada em ${canalId} por ${ctx.uid}`);
  return ctx.atualizar(await painel(ctx, { ok: !!m, canal: canalId }));
}

module.exports = {
  nome: 'divulgar',
  card, convite,
  comandos: [{
    perm: 'dev',
    dados: new SlashCommandBuilder().setName('divulgar').setDescription('Divulgação do KodaFive: prévia e envio do card "adicione grátis".').setContexts(InteractionContextType.Guild),
    run: async (ctx) => ctx.responder(await painel(ctx)),
  }],
  rotas: {
    inicio: { perm: 'dev', run: async (ctx) => ctx.atualizar(await painel(ctx)) },
    aqui: { perm: 'dev', run: (ctx) => enviar(ctx, ctx.i.channelId) },
    canal: { perm: 'dev', run: (ctx) => enviar(ctx, ctx.valores[0]) },
  },
};
