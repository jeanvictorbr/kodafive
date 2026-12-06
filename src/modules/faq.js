// Respostas automáticas (Premium): palavra-chave → resposta. Zero consulta ao banco por mensagem (cache).
const db = require('../core/db');
const kit = require('../ui/kit');
const T = require('../ui/theme');
const { topoVivo } = require('../ui/topo');
const nav = require('../ui/nav');
const cfgRepo = require('../repo/config');
const { criarCache } = require('../core/cache');

const LIMITE = 20;
const cache = criarCache({ ttl: 300_000, max: 5000 });
const cooldown = criarCache({ ttl: 20_000, max: 20_000 });

const normalizar = (s) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
const escapar = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

async function regras(gid) {
  return cache.obter(gid, async () => {
    const cfg = await cfgRepo.obter(gid);
    if (cfg.faq_ativo === false || !(await cfgRepo.premium(cfg))) return [];
    const rows = await db.rows('SELECT palavra_chave, resposta FROM auto_resposta WHERE guild_id = $1 LIMIT $2', [gid, LIMITE]);
    return rows.map(r => ({ re: new RegExp(`(^|[^\\p{L}\\p{N}])${escapar(normalizar(r.palavra_chave))}($|[^\\p{L}\\p{N}])`, 'u'), resposta: r.resposta, chave: r.palavra_chave }));
  });
}

async function painel(ctx) {
  const cfg = await ctx.cfg();
  const rows = await db.rows('SELECT id, palavra_chave, resposta FROM auto_resposta WHERE guild_id = $1 ORDER BY id', [ctx.gid]);
  const t = await topoVivo(ctx.guild, 'faq', {
    titulo: 'Respostas Automáticas', sub: 'Quando alguém escrever a palavra-chave, o bot responde na hora.',
    kpis: [
      { rotulo: 'Situação', valor: cfg.faq_ativo !== false ? 'Ligado' : 'Desligado', tom: cfg.faq_ativo !== false ? 'ok' : null },
      { rotulo: 'Respostas', valor: `${rows.length}/${LIMITE}` },
    ],
    ajustes: [{ rotulo: 'Criar a primeira resposta', ok: rows.length > 0 }],
  });
  return { ...kit.msg(kit.painel('faq', [
    ...t.itens,
    kit.sep(),
    kit.texto(`${kit.status(cfg.faq_ativo !== false, 'Ligado', 'Desligado')} • **${rows.length}/${LIMITE}** respostas\n` +
      (rows.length ? rows.map(r => `\`${r.palavra_chave}\` → ${r.resposta.slice(0, 70).replace(/\n/g, ' ')}${r.resposta.length > 70 ? '…' : ''}`).join('\n') : '-# Exemplo: `ip` → endereço de conexão da cidade.')),
    kit.sep(),
    kit.linha(
      kit.botao({ id: 'faq:nova', rotulo: 'Nova resposta', estilo: 'sucesso', emoji: 'adicionar', desativado: rows.length >= LIMITE }),
      kit.botao({ id: 'faq:remover', rotulo: 'Remover', emoji: 'remover', desativado: !rows.length }),
      kit.botao({ id: 'faq:alternar', rotulo: cfg.faq_ativo !== false ? 'Desligar' : 'Ligar', estilo: cfg.faq_ativo !== false ? 'perigo' : 'sucesso' }),
    ),
    nav.voltar(),
  ]), { efemero: true }), ...t.anexo };
}

module.exports = {
  nome: 'faq',
  painel, LIMITE, invalidar: (gid) => cache.delete(gid),
  rotas: {
    nova: {
      vip: true, abreModal: true,
      run: (ctx) => ctx.modal(kit.modal({ id: 'faq:nova_ok', titulo: 'Nova resposta automática', campos: [
        kit.campoTexto({ id: 'chave', rotulo: 'Palavra-chave', max: 40, placeholder: 'Ex.: ip, regras, como entrar' }),
        kit.campoTexto({ id: 'resposta', rotulo: 'Resposta', longo: true, max: 1500 }),
      ] })),
    },
    nova_ok: {
      vip: true,
      run: async (ctx) => {
        const n = await db.one('SELECT COUNT(*)::int AS n FROM auto_resposta WHERE guild_id = $1', [ctx.gid]);
        if (n.n >= LIMITE) return ctx.erro(`Limite de ${LIMITE} respostas atingido.`);
        await db.query('INSERT INTO auto_resposta (guild_id, palavra_chave, resposta) VALUES ($1,$2,$3) ON CONFLICT (guild_id, palavra_chave) DO UPDATE SET resposta = $3',
          [ctx.gid, ctx.campo('chave').toLowerCase(), ctx.campo('resposta')]);
        cache.delete(ctx.gid);
        return ctx.atualizar(await painel(ctx));
      },
    },
    remover: {
      run: async (ctx) => {
        const rows = await db.rows('SELECT id, palavra_chave FROM auto_resposta WHERE guild_id = $1 ORDER BY id', [ctx.gid]);
        return ctx.atualizar(kit.msg(kit.painel('faq', [
          kit.texto('## Remover respostas'),
          kit.linha(kit.menu({ id: 'faq:remover_ok', placeholder: 'Escolha', max: rows.length, opcoes: rows.map(r => ({ rotulo: r.palavra_chave, valor: String(r.id) })) })),
          nav.voltarModulo('faq'),
        ])));
      },
    },
    remover_ok: {
      run: async (ctx) => {
        await db.query('DELETE FROM auto_resposta WHERE guild_id = $1 AND id = ANY($2::int[])', [ctx.gid, ctx.valores.map(Number)]);
        cache.delete(ctx.gid);
        return ctx.atualizar(await painel(ctx));
      },
    },
    alternar: {
      run: async (ctx) => {
        const cfg = await ctx.cfg();
        await cfgRepo.salvar(ctx.gid, { faq_ativo: cfg.faq_ativo === false });
        cache.delete(ctx.gid);
        return ctx.atualizar(await painel(ctx));
      },
    },
  },
  eventos: {
    messageCreate: async (msg) => {
      if (!msg.guildId || msg.author.bot || !msg.content) return;
      const lista = await regras(msg.guildId);
      if (!lista.length) return;
      const texto = normalizar(msg.content);
      const r = lista.find(x => x.re.test(texto));
      if (!r) return;
      const k = `${msg.channelId}:${r.chave}`;
      if (cooldown.has(k)) return; // não repete a mesma resposta no mesmo canal em 20 s
      cooldown.set(k, 1);
      const cartao = kit.msg(kit.painel('faq', [
        kit.texto(r.resposta),
        kit.texto(`-# ${T.e('faq')} Resposta automática • ${msg.guild?.name || T.MARCA.nome}`),
      ]), { mencoes: { parse: [], replied_user: false } });
      await msg.reply(cartao).catch(() => {});
    },
  },
};
