// Alerta Geral: convocação por DM para todos de um cargo (inclusive quem está offline).
const kit = require('../ui/kit');
const { topoVivo } = require('../ui/topo');
const nav = require('../ui/nav');
const T = require('../ui/theme');
const cfgRepo = require('../repo/config');
const dc = require('../core/discord');
const { criarCache } = require('../core/cache');

const emAndamento = new Set();
const ultimo = criarCache({ ttl: 5 * 60_000, max: 5000 }); // 1 alerta a cada 5 min por servidor

async function painel(ctx) {
  const cfg = await ctx.cfg();
  const papel = cfg.cargo_alerta_id ? ctx.guild?.roles?.cache?.get(cfg.cargo_alerta_id) : null;
  const t = await topoVivo(ctx.guild, 'alerta', {
    titulo: 'Alerta Geral', sub: 'Convoque a facção por mensagem direta. Chega até para quem está offline.',
    kpis: [
      { rotulo: 'Cargo convocado', valor: papel?.name || '—' },
      { rotulo: 'Membros no cargo', valor: papel?.members?.size ?? '—' },
    ],
    ajustes: [{ rotulo: 'Cargo convocado', ok: !!cfg.cargo_alerta_id }],
  });
  return { ...kit.msg(kit.painel('alerta', [
    ...t.itens,
    kit.sep(),
    kit.texto(kit.campo('Cargo convocado', kit.cargo(cfg.cargo_alerta_id))),
    kit.sep(),
    nav.seletorCargo('cargo_alerta_id', 'alerta', 'Cargo que recebe o alerta', cfg.cargo_alerta_id),
    nav.voltar([kit.botao({ id: 'alerta:disparar', rotulo: 'Disparar alerta', estilo: 'perigo', emoji: 'alerta', desativado: !cfg.cargo_alerta_id })]),
  ]), { efemero: true }), ...t.anexo };
}

module.exports = {
  nome: 'alerta',
  painel,
  rotas: {
    disparar: {
      abreModal: true,
      run: (ctx) => ctx.modal(kit.modal({ id: 'alerta:enviar', titulo: 'Disparar Alerta Geral', campos: [
        kit.campoTexto({ id: 'titulo', rotulo: 'Título', max: 80, placeholder: 'Ex.: Reunião geral agora' }),
        kit.campoTexto({ id: 'texto', rotulo: 'Mensagem', longo: true, max: 1500 }),
        kit.campoEscolha({ id: 'nivel', rotulo: 'Urgência', opcoes: [
          { valor: 'info', rotulo: 'Aviso', descricao: 'Informativo' },
          { valor: 'alta', rotulo: 'Urgente', descricao: 'Todos precisam responder', padrao: true },
          { valor: 'guerra', rotulo: 'Emergência', descricao: 'Ação imediata' },
        ] }),
      ] })),
    },
    enviar: {
      run: async (ctx) => {
        const cfg = await ctx.cfg();
        if (!cfg.cargo_alerta_id) return ctx.erro('Escolha primeiro o cargo que recebe o alerta.');
        if (emAndamento.has(ctx.gid)) return ctx.info('Já existe um alerta sendo enviado. Aguarde terminar.');
        if (ultimo.has(ctx.gid)) return ctx.info('Aguarde alguns minutos entre um alerta e outro.');
        emAndamento.add(ctx.gid); ultimo.set(ctx.gid, 1);
        try {
          await ctx.adiar();
          const nivel = ctx.escolha('nivel') || 'alta';
          const cor = { info: 0x3B82F6, alta: 0xF97316, guerra: 0xDC2626 }[nivel];
          const selo = { info: 'ℹ️ AVISO', alta: '🚨 URGENTE', guerra: '🔥 EMERGÊNCIA' }[nivel];
          const payload = kit.msg(kit.painel('alerta', [
            kit.galeria(T.banner('alerta')),
            kit.texto(`-# ${selo} • ${cfg.nome_faccao || ctx.guild.name}\n# ${ctx.campo('titulo')}\n${ctx.campo('texto')}`),
            kit.rodape(`enviado por ${ctx.membro?.displayName || ctx.i.user.username}`),
          ], { cor }));
          const membros = await dc.todosMembros(ctx.guild);
          const alvos = [...membros.values()].filter(m => !m.user.bot && m.roles.cache.has(cfg.cargo_alerta_id));
          let ok = 0;
          for (const m of alvos) {
            if (await dc.dm(m.user, payload)) ok++;
            await new Promise(r => setTimeout(r, 400)); // ritmo seguro para não ser bloqueado pelo Discord
          }
          cfgRepo.auditar(ctx.gid, ctx.uid, 'alerta.disparar', `${ok}/${alvos.length}`);
          return ctx.ok(`Alerta entregue para **${ok}** de **${alvos.length}** membros.${alvos.length - ok ? `\n-# ${alvos.length - ok} estão com a DM fechada.` : ''}`);
        } finally { emAndamento.delete(ctx.gid); }
      },
    },
  },
};
