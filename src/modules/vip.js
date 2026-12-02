// KodaFive Premium: ativação por chave, validade e expiração automática.
const db = require('../core/db');
const kit = require('../ui/kit');
const { topoVivo } = require('../ui/topo');
const nav = require('../ui/nav');
const T = require('../ui/theme');
const cfgRepo = require('../repo/config');
const { ts } = require('../core/time');
const { webhook } = require('../core/log');

const BENEFICIOS = [
  ['🎭', 'Identidade do bot', 'Nome, foto, banner e bio só no seu servidor, e a assinatura de todos os painéis com o nome da sua facção'],
  ['⬆️', 'Promoção automática', 'O bot sugere quem merece subir de cargo; a liderança aprova em 1 clique'],
  ['🧹', 'Expurgo automático', 'Aviso por DM e remoção de inativos, sem trabalho manual'],
  ['📰', 'Boletim semanal', 'Relatório completo da facção, toda segunda-feira, no canal escolhido'],
  ['🧬', 'Organograma vivo', 'Hierarquia sempre atualizada, que se ajusta sozinha quando os cargos mudam'],
  ['🤝', 'Diplomacia', 'Painel público de alianças e rivais da facção'],
  ['🗳️', 'Sugestões', 'Caixa de ideias com análise da liderança em tópico privado'],
  ['💬', 'Respostas automáticas', 'Até 20 palavras-chave respondidas na hora, em cartão'],
];

function oferta() {
  return kit.msg(kit.painel('vip', [
    ...kit.cabecalho('vip', 'Recurso Premium', 'Esta função faz parte do **KodaFive Premium**.'),
    kit.sep(),
    kit.texto(BENEFICIOS.map(([e, t, d]) => `${e} **${t}**\n-# ${d}`).join('\n')),
    kit.sep(),
    kit.linha(
      kit.botao({ id: 'vip:resgatar', rotulo: 'Ativar chave', estilo: 'sucesso', emoji: 'vip' }),
      kit.botao({ url: T.MARCA.site, rotulo: 'Adquirir Premium' }),
    ),
    kit.rodape(),
  ]), { efemero: true });
}

async function painel(ctx) {
  const cfg = await ctx.cfg();
  const ativo = await cfgRepo.premium(cfg);
  const gratis = (await cfgRepo.global('modo_gratuito')) === 'true';
  const validade = !ativo ? 'Plano **Essencial** (gratuito)'
    : gratis && !cfg.is_vip ? 'Liberado para todos durante a campanha'
    : cfg.vip_expira_em ? `Válido até ${ts(cfg.vip_expira_em, 'D')} (${ts(cfg.vip_expira_em, 'R')})` : 'Vitalício';
  const t = await topoVivo(ctx.guild, 'vip', {
    titulo: 'KodaFive Premium', sub: ativo ? 'Ativo neste servidor. Todas as funções liberadas.' : 'Desbloqueie a operação completa da sua facção.',
    kpis: [
      { rotulo: 'Plano', valor: ativo ? 'Premium' : 'Essencial', tom: ativo ? 'ok' : null },
      { rotulo: 'Validade', valor: !ativo ? '—' : gratis && !cfg.is_vip ? 'Campanha' : cfg.vip_expira_em ? new Date(cfg.vip_expira_em).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' }) : 'Vitalício' },
    ],
  });
  return { ...kit.msg(kit.painel('vip', [
    ...t.itens,
    kit.sep(),
    kit.texto(kit.campo('Situação', validade)),
    kit.sep(),
    kit.texto(BENEFICIOS.map(([e, t, d]) => `${e} **${t}** — ${d}`).join('\n')),
    kit.sep(),
    nav.voltar([
      kit.botao({ id: 'vip:resgatar', rotulo: ativo ? 'Renovar com chave' : 'Ativar chave', estilo: 'sucesso', emoji: 'vip' }),
      kit.botao({ url: T.MARCA.site, rotulo: 'Adquirir Premium' }),
    ]),
    kit.rodape(),
  ]), { efemero: true }), ...t.anexo };
}

async function resgatar(gid, uid, chave) {
  return db.tx(async (c) => {
    const { rows: [k] } = await c.query('SELECT * FROM vip_keys WHERE key = $1 FOR UPDATE', [chave]);
    if (!k) return { erro: 'Chave não encontrada. Confira se digitou exatamente como recebeu.' };
    const usos = k.usos_atual || 0, max = k.usos_max || 1;
    if (k.usada || usos >= max) return { erro: 'Esta chave já foi utilizada.' };
    const { rows: [cfg] } = await c.query('SELECT vip_expira_em, is_vip FROM server_config WHERE guild_id = $1', [gid]);
    let expira = null;
    if (k.dias_validade > 0) {
      const base = cfg?.is_vip && cfg.vip_expira_em && new Date(cfg.vip_expira_em) > new Date() ? new Date(cfg.vip_expira_em) : new Date();
      expira = new Date(base.getTime() + k.dias_validade * 86_400_000);
    } else if (cfg?.is_vip && !cfg.vip_expira_em) expira = null;
    await c.query('INSERT INTO server_config (guild_id) VALUES ($1) ON CONFLICT DO NOTHING', [gid]);
    await c.query("UPDATE server_config SET is_vip = true, vip_expira_em = $2, vip_origem = 'key' WHERE guild_id = $1", [gid, expira]);
    await c.query('UPDATE vip_keys SET usos_atual = $2, usada = $3, usada_por = $4, guild_id = $5 WHERE key = $1',
      [chave, usos + 1, usos + 1 >= max, uid, gid]);
    return { expira, dias: k.dias_validade };
  });
}

module.exports = {
  nome: 'vip',
  oferta,
  painel,
  BENEFICIOS,
  rotas: {
    painel: { perm: 'admin', run: async (ctx) => ctx.atualizar(await painel(ctx)) },
    resgatar: {
      perm: 'admin', abreModal: true,
      run: (ctx) => ctx.modal(kit.modal({ id: 'vip:enviar', titulo: 'Ativar KodaFive Premium', campos: [
        kit.campoTexto({ id: 'chave', rotulo: 'Chave de ativação', placeholder: 'KODA-XXXXX-XXXXX-XXXXX', min: 8, max: 50 }),
      ] })),
    },
    enviar: {
      perm: 'admin',
      run: async (ctx) => {
        const chave = ctx.campo('chave').toUpperCase().replace(/\s+/g, '');
        const r = await resgatar(ctx.gid, ctx.uid, chave);
        if (r.erro) return ctx.erro(r.erro, { titulo: 'Não foi possível ativar' });
        cfgRepo.invalidar(ctx.gid);
        cfgRepo.auditar(ctx.gid, ctx.uid, 'vip.ativar', chave.slice(0, 9) + '…');
        webhook({ title: 'Premium ativado', color: 0xFACC15, description: `**${ctx.guild?.name}** (\`${ctx.gid}\`)\npor <@${ctx.uid}> • ${r.dias > 0 ? `${r.dias} dias` : 'vitalício'}` });
        return ctx.ok(`O **KodaFive Premium** está ativo neste servidor.\n${r.expira ? `Validade: ${ts(r.expira, 'D')}` : 'Validade: **vitalício**'}`, { titulo: 'Premium ativado 💎' });
      },
    },
  },
  agendas: [{
    nome: 'expirar', cada: 30,
    run: async () => {
      const vencidos = await db.rows("UPDATE server_config SET is_vip = false WHERE is_vip = true AND vip_expira_em IS NOT NULL AND vip_expira_em < NOW() RETURNING guild_id");
      for (const v of vencidos) cfgRepo.invalidar(v.guild_id);
      if (vencidos.length) webhook({ title: 'Premium expirado', color: 0x94A3B8, description: vencidos.map(v => `\`${v.guild_id}\``).join('\n').slice(0, 3500) });
    },
  }],
};
