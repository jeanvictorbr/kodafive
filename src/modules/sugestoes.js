// Sugestões (Premium): o membro envia, a liderança analisa em tópico privado e o autor recebe a decisão por DM.
const db = require('../core/db');
const kit = require('../ui/kit');
const { cartaoDM } = require('../ui/dm');
const { topoVivo } = require('../ui/topo');
const nav = require('../ui/nav');
const T = require('../ui/theme');
const cfgRepo = require('../repo/config');
const dc = require('../core/discord');
const { ts } = require('../core/time');

const STATUS = {
  pendente: { t: '🟡 Aguardando análise', cor: T.MODULOS.sugestoes.cor },
  analise: { t: '🔍 Em análise', cor: 0x3B82F6 },
  aprovada: { t: '✅ Aprovada', cor: 0x10B981 },
  recusada: { t: '⛔ Recusada', cor: 0xEF4444 },
};
const PADRAO_DESC = 'Tem uma ideia para melhorar a facção? Envie aqui. A liderança analisa todas e você recebe a resposta por DM.';

const conf = async (gid) => (await db.one('SELECT * FROM config_sugestao WHERE guild_id = $1', [gid])) || {};

function card(s, user, decisor) {
  const st = STATUS[s.status] || STATUS.pendente;
  return kit.msg(kit.painel('sugestoes', [
    kit.secao([`## ${T.e('sugestoes')} Sugestão #${s.id}`, `<@${s.user_id}> • ${ts(s.criada_em, 'R')}`],
      kit.thumb(user?.displayAvatarURL?.({ size: 128 }) || T.asset('logo/kodafive-icone.png'))),
    kit.sep(),
    kit.texto(`### ${s.titulo}\n${s.descricao}`),
    kit.sep(),
    kit.texto(`**Situação:** ${st.t}${decisor ? ` • por <@${decisor}>` : ''}`),
    s.status === 'aprovada' || s.status === 'recusada' ? null : kit.linha(
      kit.botao({ id: `sugestoes:decidir:aprovada:${s.id}`, rotulo: 'Aprovar', estilo: 'sucesso', emoji: 'ok' }),
      kit.botao({ id: `sugestoes:decidir:recusada:${s.id}`, rotulo: 'Recusar', estilo: 'perigo', emoji: 'erro' }),
      s.status === 'analise' ? null : kit.botao({ id: `sugestoes:decidir:analise:${s.id}`, rotulo: 'Em análise', estilo: 'primario', emoji: { name: '🔍' } }),
    ),
  ], { cor: st.cor }));
}

async function painel(ctx) {
  const c = await conf(ctx.gid);
  const st = await db.rows('SELECT status, COUNT(*)::int AS n FROM sugestoes WHERE guild_id = $1 GROUP BY status', [ctx.gid]);
  const n = (s) => st.find(x => x.status === s)?.n || 0;
  const t = await topoVivo(ctx.guild, 'sugestoes', {
    titulo: 'Sugestões', sub: 'Caixa de ideias com análise da liderança em tópico privado.',
    kpis: [
      { rotulo: 'Pendentes', valor: n('pendente'), tom: n('pendente') ? 'alerta' : null },
      { rotulo: 'Em análise', valor: n('analise') },
      { rotulo: 'Aprovadas', valor: n('aprovada'), tom: n('aprovada') ? 'ok' : null },
      { rotulo: 'Recusadas', valor: n('recusada') },
    ],
    ajustes: [{ rotulo: 'Canal de análise', ok: !!c.canal_analise_id }],
  });
  return { ...kit.msg(kit.painel('sugestoes', [
    ...t.itens,
    kit.sep(),
    kit.texto(`${kit.campo('Canal de análise (privado)', kit.canal(c.canal_analise_id))}\n🟡 ${n('pendente')} pendentes • 🔍 ${n('analise')} em análise • ✅ ${n('aprovada')} aprovadas • ⛔ ${n('recusada')} recusadas`),
    kit.sep(),
    kit.linha(kit.menuCanal({ id: 'sugestoes:canal', placeholder: 'Canal privado de análise', padrao: [c.canal_analise_id] })),
    nav.voltar([
      kit.botao({ id: 'sugestoes:visual', rotulo: 'Personalizar', emoji: 'editar' }),
      kit.botao({ id: 'sugestoes:publicar', rotulo: 'Publicar painel', estilo: 'primario', emoji: 'publicar' }),
    ]),
  ]), { efemero: true }), ...t.anexo };
}

const publico = (c, cfg) => kit.msg(kit.painel('sugestoes', [
  kit.galeria(c.banner_url || T.banner('sugestoes')),
  kit.texto(`# ${T.e('sugestoes')} Caixa de Sugestões\n${c.descricao || PADRAO_DESC}`),
  kit.linha(kit.botao({ id: 'sugestoes:abrir', rotulo: 'Enviar sugestão', estilo: 'primario', emoji: 'sugestoes' })),
  kit.rodape(cfg.nome_faccao),
]));

// Publica a caixa de sugestões num canal (botão "Publicar" e Arquiteto)
async function publicarEm(guild, canalId) {
  return dc.enviar(guild.client, canalId, publico(await conf(guild.id), await cfgRepo.obter(guild.id)));
}

module.exports = {
  nome: 'sugestoes',
  painel, publicarEm,
  legado: [
    [/^btn_enviar_sugestao$/, 'sugestoes:abrir'],
    [/^btn_sug_aprovar_(\d+)$/, (m) => `sugestoes:decidir:aprovada:${m[1]}`],
    [/^btn_sug_recusar_(\d+)$/, (m) => `sugestoes:decidir:recusada:${m[1]}`],
    [/^btn_sug_analisar_(\d+)$/, (m) => `sugestoes:decidir:analise:${m[1]}`],
  ],
  rotas: {
    abrir: {
      perm: 'publico', vip: true, abreModal: true,
      run: (ctx) => ctx.modal(kit.modal({ id: 'sugestoes:enviar', titulo: 'Nova sugestão', campos: [
        kit.campoTexto({ id: 'titulo', rotulo: 'Título', max: 100, placeholder: 'Resuma a ideia em uma frase' }),
        kit.campoTexto({ id: 'desc', rotulo: 'Detalhes', longo: true, min: 10, max: 1500 }),
      ] })),
    },
    enviar: {
      perm: 'publico', vip: true, modo: 'reply',
      unico: (ctx) => `${ctx.campo('titulo')}:${ctx.campo('desc')}`,
      run: async (ctx) => {
        const c = await conf(ctx.gid);
        if (!c.canal_analise_id) return ctx.erro('As sugestões ainda não foram configuradas pela administração.');
        const s = await db.one('INSERT INTO sugestoes (guild_id, user_id, titulo, descricao) VALUES ($1,$2,$3,$4) RETURNING *', [ctx.gid, ctx.uid, ctx.campo('titulo'), ctx.campo('desc')]);
        const m = await dc.enviar(ctx.client, c.canal_analise_id, card(s, ctx.i.user));
        if (!m) { await db.query('DELETE FROM sugestoes WHERE id = $1', [s.id]); return ctx.erro('Não consegui entregar a sugestão. Avise a administração.'); }
        ctx.feito(`Sugestão #${s.id} enviada para a liderança. Você recebe a decisão por DM.`);
        const th = await m.startThread({ name: `Sugestão #${s.id} • ${s.titulo}`.slice(0, 95), autoArchiveDuration: 1440 }).catch(() => null);
        await db.query('UPDATE sugestoes SET mensagem_analise_id = $2, thread_id = $3 WHERE id = $1', [s.id, m.id, th?.id || null]);
        return ctx.ok('Sugestão enviada para a liderança. Você recebe a decisão por DM.', { titulo: `Sugestão #${s.id}` });
      },
    },
    decidir: {
      run: async (ctx, [status, id]) => {
        if (!STATUS[status]) return ctx.erro('Ação inválida.');
        const s = await db.one("UPDATE sugestoes SET status = $3 WHERE id = $1 AND guild_id = $2 AND status NOT IN ('aprovada','recusada') RETURNING *", [+id, ctx.gid, status]);
        if (!s) return ctx.info('Esta sugestão já foi decidida.');
        const autor = await ctx.client.users.fetch(s.user_id).catch(() => null);
        if (autor && status !== 'pendente') {
          const cfg = await ctx.cfg();
          dc.dm(autor, cartaoDM({ modulo: 'sugestoes', emoji: '🗳️', titulo: `Sugestão #${s.id} atualizada`, guild: ctx.guild, faccao: cfg.nome_faccao || ctx.guild.name, cor: STATUS[status].cor,
            texto: `**${s.titulo}**\n**Situação:** ${STATUS[status].t}` }));
        }
        if (s.thread_id && (status === 'aprovada' || status === 'recusada')) {
          const th = await dc.canal(ctx.client, s.thread_id);
          th?.setArchived?.(true).catch(() => {});
        }
        cfgRepo.auditar(ctx.gid, ctx.uid, `sugestao.${status}`, id);
        return ctx.atualizar(card(s, autor, ctx.uid));
      },
    },
    canal: {
      run: async (ctx) => {
        await db.query('INSERT INTO config_sugestao (guild_id, canal_analise_id) VALUES ($1,$2) ON CONFLICT (guild_id) DO UPDATE SET canal_analise_id = $2', [ctx.gid, ctx.valores[0]]);
        return ctx.atualizar(await painel(ctx));
      },
    },
    visual: {
      abreModal: true,
      run: async (ctx) => {
        const c = await conf(ctx.gid);
        return ctx.modal(kit.modal({ id: 'sugestoes:visual_ok', titulo: 'Painel de sugestões', campos: [
          kit.campoTexto({ id: 'desc', rotulo: 'Texto de apresentação', longo: true, max: 1000, obrigatorio: false, valor: c.descricao, placeholder: PADRAO_DESC }),
          kit.campoTexto({ id: 'banner', rotulo: 'Link da imagem do banner', max: 250, obrigatorio: false, valor: c.banner_url, placeholder: 'https://… (vazio = banner KodaFive)' }),
        ] }));
      },
    },
    visual_ok: {
      run: async (ctx) => {
        const banner = ctx.campo('banner');
        if (banner && !/^https?:\/\/\S+$/i.test(banner)) return ctx.erro('O link do banner precisa começar com https://');
        await db.query('INSERT INTO config_sugestao (guild_id, descricao, banner_url) VALUES ($1,$2,$3) ON CONFLICT (guild_id) DO UPDATE SET descricao = $2, banner_url = $3', [ctx.gid, ctx.campo('desc') || null, banner || null]);
        return ctx.atualizar(await painel(ctx));
      },
    },
    publicar: {
      vip: true,
      run: (ctx) => ctx.atualizar(kit.msg(kit.painel('sugestoes', [
        kit.texto(`## ${T.e('publicar')} Publicar caixa de sugestões`),
        kit.linha(kit.menuCanal({ id: 'sugestoes:publicar_ok', placeholder: 'Canal público' })),
        nav.voltarModulo('sugestoes'),
      ]))),
    },
    publicar_ok: {
      unico: (ctx) => ctx.valores[0],
      vip: true,
      run: async (ctx) => {
        const falta = ctx.faltaNoCanal(ctx.valores[0]); if (falta) return ctx.erro(falta, { titulo: 'O bot não consegue publicar aí' });
        const m = await publicarEm(ctx.guild, ctx.valores[0]);
        if (!m) return ctx.erro('Não consegui publicar nesse canal. Confira as permissões do bot.');
        ctx.feito(`Caixa de sugestões publicada em <#${m.channelId}>.`);
        await ctx.atualizar(await painel(ctx));
        return ctx.ok(`Caixa de sugestões publicada em <#${m.channelId}>.`);
      },
    },
  },
};
