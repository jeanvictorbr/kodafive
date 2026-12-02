// Laboratório (só dev): dispara no canal atual um exemplo de cada função nova, com o visual de verdade.
// Nada é gravado: os cards usam dados de exemplo, os botões vêm desligados e ninguém é mencionado.
const kit = require('../ui/kit');
const T = require('../ui/theme');
const dc = require('../core/discord');
const { log } = require('../core/log');

const L = log('lab');
const DIA = 86_400_000;
const pausa = (ms) => new Promise(r => setTimeout(r, ms));

// ---------------------------------------------------------------- dados de exemplo
const exRede = () => ({
  total: 2,
  itens: [
    { categoria: 'traicao', criado_em: new Date(Date.now() - 3 * DIA), resumo: 'Passou a localização do QG para a facção rival.', status: 'ativo' },
    { categoria: 'golpe', criado_em: new Date(Date.now() - 20 * DIA), resumo: 'Sumiu com o dinheiro do baú depois do farm.', status: 'contestado' },
  ],
});

function cargosExemplo(guild) {
  const rs = [...(guild?.roles?.cache?.values?.() || [])]
    .filter(r => r.id !== guild.id && !r.managed).sort((a, b) => a.position - b.position);
  return { de: rs[0]?.id || '0', para: rs[1]?.id || rs[0]?.id || '0' };
}

const exAvaliacao = (ok = true) => ({
  ok,
  pct: ok ? 1 : 0.78,
  itens: [
    { e: '⏱️', rotulo: 'Ponto em 30 dias', atual: ok ? 42.5 : 31, meta: 40, un: ' h', ok: true },
    { e: '📦', rotulo: 'Farm em 30 dias', atual: ok ? 1850 : 960, meta: 1500, ok },
    { e: '📅', rotulo: 'Dias no servidor', atual: 37, meta: 30, ok: true },
  ],
  conduta: { e: '⚖️', rotulo: 'Sem advertência nem suspensão em 30 dias', ok: true },
});

const exSugestao = (ctx) => {
  const c = cargosExemplo(ctx.guild);
  const av = exAvaliacao(true);
  return { id: 0, status: 'pendente', user_id: ctx.uid, cargo_de_id: c.de, cargo_para_id: c.para, criado_em: new Date(), metricas: { itens: av.itens, conduta: av.conduta } };
};

async function exBoletim(ctx) {
  const cfg = await require('../repo/config').obter(ctx.gid);
  const nome = cfg.nome_faccao && cfg.nome_faccao !== 'Nossa Facção' ? cfg.nome_faccao : ctx.guild.name;
  const av = (u) => u?.displayAvatarURL?.({ extension: 'png', size: 256 }) || null;
  return {
    nome,
    iconeUrl: ctx.guild.iconURL?.({ extension: 'png', size: 256 }) || null,
    periodo: 'SEMANA DE EXEMPLO',
    nota: 87, resumo: 'Facção em alta: mais horas e mais farm que na semana passada.',
    horas: { texto: '214h', delta: 18 }, farm: { texto: kit.num(12480), delta: 32 },
    ativos: 23, novos: 4,
    destaque: { nome: ctx.i.member?.displayName || ctx.i.user.globalName || ctx.i.user.username, texto: '31h de serviço na semana', avatarUrl: av(ctx.i.user) },
    top: { titulo: 'TOP FARM DA SEMANA', itens: [
      { nome: ctx.i.user.globalName || ctx.i.user.username, valor: kit.num(3120), avatarUrl: av(ctx.i.user) },
      { nome: 'Vulgo Neguinho', valor: kit.num(2740), avatarUrl: null },
      { nome: 'Dona Cida', valor: kit.num(1980), avatarUrl: null },
    ] },
    semente: 1234,
  };
}

// ---------------------------------------------------------------- os testes
// Cada teste devolve um payload (ou uma lista). `dm: true` = é uma mensagem que normalmente chega no privado.
const TESTES = {
  rede_alerta: {
    e: '🚨', nome: 'Rede: alerta de entrada', desc: 'O que a facção vê quando entra alguém registrado',
    run: (ctx) => require('./rede').cardAlerta(ctx.i.user, exRede(), 'acabou de **entrar no servidor**.'),
  },
  rede_ficha: {
    e: '📝', nome: 'Rede: ficha com alerta', desc: 'Ficha do RH com o aviso da Rede embutido',
    run: (ctx) => require('./rh').fichaCard({
      id: 0, status: 'pendente', user_id: ctx.uid, data_registro: new Date(Date.now() - 600_000),
      nome_rp: 'Zé Pequeno', passaporte: '40028', recrutador_id: null, respostas: { faccao_antes: 'sim' },
      experiencia: 'Dois anos de RP, já fui gerente de farm em outra cidade.',
    }, ctx.i.user, { alertaRede: exRede() }),
  },
  rede_dm: {
    e: '📩', nome: 'Rede: aviso no privado', desc: 'DM de quem foi registrado, com o botão de contestar', dm: true,
    run: () => require('./rede').cardAvisoDM({ id: 0, categoria: 'traicao', resumo: 'Passou a localização do QG para a facção rival.', expira_em: new Date(Date.now() + 90 * DIA) }),
  },
  expulsao: {
    e: '🚪', nome: 'Tribunal: expulsão', desc: 'Card da expulsão compartilhada na Rede',
    run: (ctx) => kit.msg(require('./tribunal').cardPunicao(
      { id: 0, tipo: 'expulsao', user_id: ctx.uid, motivo: 'Vazou a localização do QG.', data: new Date() },
      ctx.i.user, ctx.uid, { acao: 'Banir do servidor', rede: true })),
  },
  promo_sugestao: {
    e: '⬆️', nome: 'Promoção: sugestão', desc: 'Card que a liderança aprova em 1 clique',
    run: (ctx) => require('./promocao').cardSugestao(exSugestao(ctx), ctx.i.user),
  },
  promo_anuncio: {
    e: '🎖️', nome: 'Promoção: anúncio público', desc: 'Post no canal de anúncios quando alguém sobe',
    run: async (ctx) => {
      const cfg = await require('../repo/config').obter(ctx.gid);
      const faccao = cfg.nome_faccao && cfg.nome_faccao !== 'Nossa Facção' ? cfg.nome_faccao : ctx.guild.name;
      return require('./promocao').cardAnuncio(exSugestao(ctx), ctx.i.user, faccao);
    },
  },
  promo_dm: {
    e: '🎉', nome: 'Promoção: parabéns no privado', desc: 'DM de quem foi promovido', dm: true,
    run: (ctx) => {
      const c = cargosExemplo(ctx.guild);
      return require('./promocao').cardParabens(ctx.guild.roles.cache.get(c.para)?.name || 'Gerente', ctx.guild.name);
    },
  },
  promo_perfil: {
    e: '📈', nome: 'Promoção: progresso no /perfil', desc: 'Barra rumo ao próximo cargo',
    run: (ctx) => {
      const av = exAvaliacao(false);
      return kit.msg(kit.painel('xp', [
        kit.secao([`## ${ctx.i.member?.displayName || ctx.i.user.username}`, '-# trecho do /perfil'], kit.thumb(ctx.i.user.displayAvatarURL?.({ size: 256 }) || T.asset('logo/kodafive-icone.png'))),
        kit.sep(),
        kit.texto(`### ${T.e('promocao')} Rumo a <@&${cargosExemplo(ctx.guild).para}>\n${kit.barraViva(av.pct, { cor: 'v' })}\n-# ${require('./promocao').oQueFalta(av)}`),
      ]));
    },
  },
  ponto_vivo: {
    e: '⏱️', nome: 'Bate-Ponto ao vivo', desc: 'Painel público com a imagem ao vivo deste servidor', pesado: true,
    run: async (ctx) => require('./ponto').painelPublico(ctx.guild, await require('../repo/config').obter(ctx.gid)),
  },
  perfil_cartao: {
    e: '🪪', nome: '/perfil: cartão de jogador', desc: 'Seu /perfil com anel de nível, conquistas e abas', pesado: true,
    run: async (ctx) => require('./xp').cartao(ctx.gid, ctx.uid, ctx.i.user, await require('../repo/config').obter(ctx.gid), ctx.guild),
  },
  promo_escada: {
    e: '🪜', nome: 'Promoção: escada da facção', desc: 'Painel da liderança com a escada (usa as regras deste servidor)', pesado: true,
    run: (ctx) => require('./promocao').painel(ctx, 'escada'),
  },
  central_topo: {
    e: '🛰️', nome: 'Central com topo vivo', desc: 'A Central de Comando deste servidor com nota, números e próximos passos', pesado: true,
    run: (ctx) => require('./qg').home(ctx),
  },
  rh_alistamento: {
    e: '🪪', nome: 'Recrutamento: cartão de alistamento', desc: 'Painel público com o emblema da facção (como os candidatos veem)', pesado: true,
    run: async (ctx) => {
      const cfg = await require('../repo/config').obter(ctx.gid);
      return require('./rh').painelPublico(ctx.guild, { ...cfg, painel_banner: null }, await require('./rede').participa(ctx.gid).catch(() => false));
    },
  },
  farm_vitrine: {
    e: '📦', nome: 'Farm: vitrine em imagem', desc: 'Vitrine pública com as metas e o pódio do ciclo atual', pesado: true,
    run: async (ctx) => require('./farm').vitrine(ctx.gid, await require('../repo/config').obter(ctx.gid), ctx.guild),
  },
  saude_topo: {
    e: '🩺', nome: 'Índice de Saúde com medidor', desc: 'Nota de 0 a 100 deste servidor no novo topo', pesado: true,
    run: (ctx) => require('./saude').painel(ctx),
  },
  boletim_real: {
    e: '📰', nome: 'Boletim: semana real', desc: 'Boletim completo com os números de verdade deste servidor', pesado: true,
    run: async (ctx) => require('./boletim').completo(ctx.guild, await require('../repo/config').obter(ctx.gid)),
  },
  divulgacao: {
    e: '📣', nome: 'Divulgação: card "adicione grátis"', desc: 'A arte com o botão de convite do bot', pesado: true,
    run: (ctx) => require('./divulgar').card(ctx.client),
  },
  boletim_cards: {
    e: '🖼️', nome: 'Boletim: cards de exemplo', desc: 'Feed e story com uma semana cheia (dados de exemplo)', pesado: true,
    run: async (ctx) => {
      const c = await require('../ui/cartao').gerar(await exBoletim(ctx));
      return {
        ...kit.msg(kit.painel('boletim', [
          kit.texto('## 🖼️ Cards do boletim\n**Feed** 1080×1350 e **story** 1080×1920, na cor do ícone do servidor.'),
          kit.galeria('attachment://lab-feed.png', 'attachment://lab-story.png'),
        ], { cor: parseInt(c.cor.slice(1), 16) })),
        files: [{ attachment: c.feed, name: 'lab-feed.png' }, { attachment: c.story, name: 'lab-story.png' }],
      };
    },
  },
};

// ---------------------------------------------------------------- marcação de teste
function desligar(lista) {
  for (const c of lista || []) {
    if ((c.type === 2 && !c.url) || [3, 5, 6, 7, 8].includes(c.type)) c.disabled = true;
    if (c.components) desligar(c.components);
    if (c.accessory) desligar([c.accessory]);
  }
}

// Copia o payload, desliga botões/menus, tira menções e carimba "teste" no rodapé
function marcar(payload, t) {
  const components = JSON.parse(JSON.stringify(payload.components || []));
  desligar(components);
  const faixa = kit.texto(`-# 🧪 **Laboratório** • ${t.nome} • só um teste, nada foi gravado`);
  const caixa = components.find(c => c.type === 17);
  if (caixa) caixa.components.push(faixa); else components.push(faixa);
  return { ...payload, components, flags: kit.FLAG_V2, allowed_mentions: { parse: [] } };
}

async function rodar(ctx, chaves, { destino = 'canal' } = {}) {
  const r = { ok: [], falhou: [] };
  for (const k of chaves) {
    const t = TESTES[k];
    if (!t) continue;
    try {
      const payloads = [].concat(await t.run(ctx));
      for (const p of payloads) {
        const m = marcar(p, t);
        const enviado = destino === 'dm' ? await dc.dm(ctx.i.user, m) : await dc.enviar(ctx.client, ctx.i.channelId, m);
        if (!enviado) throw new Error(destino === 'dm' ? 'sua DM está fechada' : 'sem permissão para enviar neste canal');
      }
      r.ok.push(k);
    } catch (e) {
      L.warn(`teste ${k} falhou`, e?.message || e);
      r.falhou.push(`${t.e} ${t.nome}: ${String(e?.message || e).slice(0, 120)}`);
    }
    await pausa(350); // não tomar rate limit no canal
  }
  return r;
}

// ---------------------------------------------------------------- painel
function painel(ctx, resultado) {
  const opcoes = Object.entries(TESTES).map(([k, t]) => ({ rotulo: t.nome, valor: k, descricao: t.desc, emoji: t.e }));
  const status = resultado ? [
    kit.sep(),
    kit.texto([
      resultado.ok.length ? `✅ **${resultado.ok.length}** ${resultado.ok.length === 1 ? 'teste enviado' : 'testes enviados'} ${resultado.destino === 'dm' ? 'no seu privado' : `em <#${ctx.i.channelId}>`}.` : null,
      ...resultado.falhou.map(f => `⛔ ${f}`),
    ].filter(Boolean).join('\n')),
  ] : [];
  return kit.msg(kit.painel('dev', [
    kit.texto(`## 🧪 Laboratório\nDispara em <#${ctx.i.channelId}> um exemplo de cada função nova, com o visual de verdade.\n-# Dados de exemplo, botões desligados, ninguém é mencionado e nada é gravado. O boletim "semana real" lê os números deste servidor.`),
    kit.linha(kit.menu({ id: 'lab:rodar', placeholder: 'Escolha um ou mais testes…', opcoes, min: 1, max: opcoes.length })),
    kit.linha(
      kit.botao({ id: 'lab:tudo', rotulo: 'Rodar todos aqui', estilo: 'primario', emoji: { name: '🧪' } }),
      kit.botao({ id: 'lab:dm', rotulo: 'Testar as DMs no meu privado', emoji: { name: '📩' } }),
      kit.botao({ id: 'dev:inicio', rotulo: 'Voltar', emoji: 'voltar' }),
    ),
    ...status,
  ]), { efemero: true });
}

const executar = (chaves, destino) => async (ctx) => {
  await ctx.adiar(); // gerar imagens pode passar de 3 s
  const r = await rodar(ctx, typeof chaves === 'function' ? chaves(ctx) : chaves, { destino });
  return ctx.atualizar(painel(ctx, { ...r, destino }));
};

module.exports = {
  nome: 'lab',
  TESTES, marcar, rodar,
  rotas: {
    inicio: { perm: 'dev', run: async (ctx) => ctx.atualizar(painel(ctx)) },
    rodar: { perm: 'dev', run: executar((ctx) => ctx.valores) },
    tudo: { perm: 'dev', run: executar(Object.keys(TESTES)) },
    dm: { perm: 'dev', run: executar(Object.keys(TESTES).filter(k => TESTES[k].dm), 'dm') },
  },
};
