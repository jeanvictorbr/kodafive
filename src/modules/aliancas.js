// Diplomacia (Premium): painel público de alianças e rivais.
const db = require('../core/db');
const kit = require('../ui/kit');
const { topoVivo } = require('../ui/topo');
const nav = require('../ui/nav');
const T = require('../ui/theme');
const cfgRepo = require('../repo/config');
const dc = require('../core/discord');

const listar = (gid) => db.rows('SELECT * FROM aliancas WHERE guild_id = $1 ORDER BY tipo, posicao, id LIMIT 30', [gid]);

function linhaDe(a) {
  return `**${a.nome}**${a.descricao ? `\n-# ${a.descricao.slice(0, 120)}` : ''}`;
}

async function publico(gid, cfg) {
  const todas = await listar(gid);
  const al = todas.filter(a => a.tipo !== 'rival'), rv = todas.filter(a => a.tipo === 'rival');
  const bloco = (lista) => lista.slice(0, 12).map(a => (a.icone_url ? kit.secao(linhaDe(a), kit.thumb(a.icone_url)) : kit.texto(linhaDe(a))));
  return kit.msg(kit.painel('aliancas', [
    kit.galeria(T.banner('aliancas')),
    kit.texto(`# ${T.e('aliancas')} Diplomacia\nRelações oficiais da **${cfg.nome_faccao || 'facção'}**.`),
    kit.sep(),
    kit.texto(`### 🤝 Aliados • ${al.length}`),
    ...(al.length ? bloco(al) : [kit.texto('-# Nenhuma aliança registrada.')]),
    kit.sep(),
    kit.texto(`### ⚔️ Rivais • ${rv.length}`),
    ...(rv.length ? bloco(rv) : [kit.texto('-# Nenhum rival registrado.')]),
    kit.rodape(cfg.nome_faccao),
  ]));
}

async function atualizarPublico(client, gid) {
  const cfg = await cfgRepo.obter(gid);
  if (!cfg.canal_vitrine_id) return;
  const m = await dc.publicarOuEditar(client, cfg.canal_vitrine_id, cfg.msg_vitrine_id, await publico(gid, cfg));
  if (m && m.id !== cfg.msg_vitrine_id) await cfgRepo.salvar(gid, { msg_vitrine_id: m.id });
}

async function painel(ctx) {
  const cfg = await ctx.cfg();
  const todas = await listar(ctx.gid);
  const t = await topoVivo(ctx.guild, 'aliancas', {
    titulo: 'Diplomacia', sub: 'Alianças e rivalidades em um painel público que se atualiza sozinho.',
    kpis: [
      { rotulo: 'Alianças', valor: todas.filter(a => a.tipo !== 'rival').length, tom: 'ok' },
      { rotulo: 'Rivais', valor: todas.filter(a => a.tipo === 'rival').length, tom: 'ruim' },
    ],
    ajustes: [{ rotulo: 'Publicar o painel', ok: !!cfg.canal_vitrine_id }],
  });
  return { ...kit.msg(kit.painel('aliancas', [
    ...t.itens,
    kit.sep(),
    kit.texto(`${kit.campo('Painel público', cfg.canal_vitrine_id ? `<#${cfg.canal_vitrine_id}>` : '`não publicado`')}\n` +
      (todas.length ? todas.map(a => `${a.tipo === 'rival' ? '⚔️' : '🤝'} ${a.nome}`).join('\n') : '-# Nada registrado.')),
    kit.sep(),
    kit.linha(
      kit.botao({ id: 'aliancas:nova:alianca', rotulo: 'Nova aliança', estilo: 'sucesso', emoji: { name: '🤝' } }),
      kit.botao({ id: 'aliancas:nova:rival', rotulo: 'Novo rival', estilo: 'perigo', emoji: { name: '⚔️' } }),
      kit.botao({ id: 'aliancas:remover', rotulo: 'Remover', emoji: 'remover', desativado: !todas.length }),
    ),
    nav.voltar([kit.botao({ id: 'aliancas:publicar', rotulo: 'Publicar painel', estilo: 'primario', emoji: 'publicar' })]),
  ]), { efemero: true }), ...t.anexo };
}

// Publica a vitrine de diplomacia num canal e guarda onde está (botão "Publicar" e Arquiteto)
async function publicarEm(guild, canalId) {
  const m = await dc.enviar(guild.client, canalId, await publico(guild.id, await cfgRepo.obter(guild.id)));
  if (m) await cfgRepo.salvar(guild.id, { canal_vitrine_id: m.channelId, msg_vitrine_id: m.id });
  return m;
}

module.exports = {
  nome: 'aliancas',
  painel, publicarEm,
  rotas: {
    nova: {
      vip: true, abreModal: true,
      run: (ctx, [tipo]) => ctx.modal(kit.modal({ id: `aliancas:nova_ok:${tipo === 'rival' ? 'rival' : 'alianca'}`, titulo: tipo === 'rival' ? 'Novo rival' : 'Nova aliança', campos: [
        kit.campoTexto({ id: 'nome', rotulo: 'Nome da facção', max: 60 }),
        kit.campoTexto({ id: 'desc', rotulo: 'Descrição', longo: true, max: 300, obrigatorio: false }),
        kit.campoTexto({ id: 'icone', rotulo: 'Link do brasão (imagem)', max: 300, obrigatorio: false, placeholder: 'https://…' }),
      ] })),
    },
    nova_ok: {
      vip: true,
      run: async (ctx, [tipo]) => {
        const icone = ctx.campo('icone');
        if (icone && !/^https?:\/\/\S+$/i.test(icone)) return ctx.erro('O link do brasão precisa começar com https://');
        await db.query('INSERT INTO aliancas (guild_id, nome, tipo, descricao, icone_url) VALUES ($1,$2,$3,$4,$5)', [ctx.gid, ctx.campo('nome'), tipo, ctx.campo('desc'), icone]);
        atualizarPublico(ctx.client, ctx.gid);
        return ctx.atualizar(await painel(ctx));
      },
    },
    remover: {
      run: async (ctx) => {
        const todas = await listar(ctx.gid);
        return ctx.atualizar(kit.msg(kit.painel('aliancas', [
          kit.texto('## Remover'),
          kit.linha(kit.menu({ id: 'aliancas:remover_ok', placeholder: 'Escolha', max: Math.min(25, todas.length), opcoes: todas.map(a => ({ rotulo: a.nome, valor: String(a.id), emoji: { name: a.tipo === 'rival' ? '⚔️' : '🤝' } })) })),
          nav.voltarModulo('aliancas'),
        ])));
      },
    },
    remover_ok: {
      run: async (ctx) => {
        await db.query('DELETE FROM aliancas WHERE guild_id = $1 AND id = ANY($2::int[])', [ctx.gid, ctx.valores.map(Number)]);
        atualizarPublico(ctx.client, ctx.gid);
        return ctx.atualizar(await painel(ctx));
      },
    },
    publicar: {
      vip: true,
      run: (ctx) => ctx.atualizar(kit.msg(kit.painel('aliancas', [
        kit.texto(`## ${T.e('publicar')} Publicar diplomacia`),
        kit.linha(kit.menuCanal({ id: 'aliancas:publicar_ok', placeholder: 'Canal público' })),
        nav.voltarModulo('aliancas'),
      ]))),
    },
    publicar_ok: {
      unico: (ctx) => ctx.valores[0],
      vip: true,
      run: async (ctx) => {
        const falta = ctx.faltaNoCanal(ctx.valores[0]); if (falta) return ctx.erro(falta, { titulo: 'O bot não consegue publicar aí' });
        const m = await publicarEm(ctx.guild, ctx.valores[0]);
        if (!m) return ctx.erro('Não consegui publicar nesse canal. Confira as permissões do bot.');
        ctx.feito(`Diplomacia publicada em <#${m.channelId}>.`);
        await ctx.atualizar(await painel(ctx));
        return ctx.ok(`Diplomacia publicada em <#${m.channelId}>.`);
      },
    },
  },
};
