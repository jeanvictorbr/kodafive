// Tags de cargo: o apelido ganha o prefixo do cargo mais alto, automaticamente.
const db = require('../core/db');
const kit = require('../ui/kit');
const { topoVivo } = require('../ui/topo');
const nav = require('../ui/nav');
const T = require('../ui/theme');
const dc = require('../core/discord');
const { criarCache } = require('../core/cache');

const PADRAO_TAG = /^\[[^\]]{1,12}\]\s*/;
const cacheTags = criarCache({ ttl: 120_000, max: 5000 });
const lista = (gid) => cacheTags.obter(gid, () => db.rows('SELECT cargo_id, tag FROM cargo_tags WHERE guild_id = $1', [gid]));

function nomeLimpo(m) {
  return (m.nickname || m.user.globalName || m.user.username).replace(PADRAO_TAG, '').trim();
}

async function aplicar(m, tags) {
  if (!m || m.user.bot || !m.manageable) return 'ignorado';
  tags = tags || await lista(m.guild.id);
  if (!tags.length) return 'sem_config';
  const valida = tags.map(t => ({ ...t, pos: m.guild.roles.cache.get(t.cargo_id)?.position ?? -1 }))
    .filter(t => t.pos >= 0 && m.roles.cache.has(t.cargo_id)).sort((a, b) => b.pos - a.pos)[0];
  const atual = m.nickname || m.user.globalName || m.user.username;
  const base = nomeLimpo(m);
  const novo = valida ? `${valida.tag} ${base}`.slice(0, 32) : base;
  if (novo === atual || (!valida && !m.nickname)) return 'ok';
  await m.setNickname(novo, 'KodaFive • tag de cargo').catch(() => null);
  return 'alterado';
}

async function painel(ctx) {
  const tags = await db.rows('SELECT id, cargo_id, tag FROM cargo_tags WHERE guild_id = $1 ORDER BY id', [ctx.gid]);
  const t = await topoVivo(ctx.guild, 'tags', {
    titulo: 'Tags de Cargo', sub: 'Ao receber um cargo, o membro ganha o prefixo dele no apelido. Vale o cargo mais alto.',
    kpis: [{ rotulo: 'Tags criadas', valor: tags.length }],
    ajustes: [{ rotulo: 'Criar a primeira tag', ok: tags.length > 0 }],
  });
  return { ...kit.msg(kit.painel('tags', [
    ...t.itens,
    kit.sep(),
    kit.texto(tags.length ? tags.map(t => `\`${t.tag}\` → <@&${t.cargo_id}>`).join('\n') : '-# Nenhuma tag criada. Exemplo: `[LDR]` para Liderança.'),
    kit.sep(),
    kit.linha(
      kit.botao({ id: 'tags:nova', rotulo: 'Nova tag', estilo: 'sucesso', emoji: 'adicionar' }),
      kit.botao({ id: 'tags:remover', rotulo: 'Remover', emoji: 'remover', desativado: !tags.length }),
      kit.botao({ id: 'tags:sincronizar', rotulo: 'Aplicar em todos', estilo: 'primario', emoji: 'atualizar', desativado: !tags.length }),
    ),
    nav.voltar(),
  ]), { efemero: true }), ...t.anexo };
}

module.exports = {
  nome: 'tags',
  painel, aplicar, invalidar: (gid) => cacheTags.delete(gid),
  rotas: {
    nova: {
      run: (ctx) => ctx.atualizar(kit.msg(kit.painel('tags', [
        kit.texto('## Nova tag\nEscolha o cargo. Em seguida você digita a tag.'),
        kit.linha(kit.menuCargo({ id: 'tags:nova_cargo', placeholder: 'Cargo' })),
        nav.voltarModulo('tags'),
      ]))),
    },
    nova_cargo: {
      abreModal: true,
      run: (ctx) => ctx.modal(kit.modal({ id: `tags:nova_ok:${ctx.valores[0]}`, titulo: 'Texto da tag', campos: [
        kit.campoTexto({ id: 'tag', rotulo: 'Tag (até 10 letras)', max: 10, placeholder: 'LDR', descricao: 'Os colchetes são colocados sozinhos: LDR vira [LDR]' }),
      ] })),
    },
    nova_ok: {
      run: async (ctx, [cargo]) => {
        const tag = `[${ctx.campo('tag').replace(/[[\]]/g, '').trim().slice(0, 10)}]`;
        if (tag === '[]') return ctx.erro('A tag não pode ficar vazia.');
        await db.query('INSERT INTO cargo_tags (guild_id, cargo_id, tag) VALUES ($1,$2,$3) ON CONFLICT (guild_id, cargo_id) DO UPDATE SET tag = $3', [ctx.gid, cargo, tag]);
        cacheTags.delete(ctx.gid);
        return ctx.atualizar(await painel(ctx));
      },
    },
    remover: {
      run: async (ctx) => {
        const tags = await db.rows('SELECT id, cargo_id, tag FROM cargo_tags WHERE guild_id = $1 ORDER BY id', [ctx.gid]);
        return ctx.atualizar(kit.msg(kit.painel('tags', [
          kit.texto('## Remover tags'),
          kit.linha(kit.menu({ id: 'tags:remover_ok', placeholder: 'Tags para remover', max: tags.length,
            opcoes: tags.map(t => ({ rotulo: `${t.tag} • ${ctx.guild.roles.cache.get(t.cargo_id)?.name || 'cargo apagado'}`, valor: String(t.id) })) })),
          nav.voltarModulo('tags'),
        ])));
      },
    },
    remover_ok: {
      run: async (ctx) => {
        await db.query('DELETE FROM cargo_tags WHERE guild_id = $1 AND id = ANY($2::int[])', [ctx.gid, ctx.valores.map(Number)]);
        cacheTags.delete(ctx.gid);
        return ctx.atualizar(await painel(ctx));
      },
    },
    sincronizar: {
      run: async (ctx) => {
        await ctx.adiar('update');
        const tags = await lista(ctx.gid);
        const membros = await dc.todosMembros(ctx.guild);
        let alterados = 0, sem = 0;
        for (const m of membros.values()) {
          const r = await aplicar(m, tags);
          if (r === 'alterado') { alterados++; await new Promise(res => setTimeout(res, 350)); }
          if (r === 'ignorado' && !m.user.bot) sem++;
        }
        await ctx.atualizar(await painel(ctx));
        return ctx.ok(`**${alterados}** apelidos atualizados.${sem ? `\n-# ${sem} membros acima do cargo do bot não puderam ser alterados.` : ''}`);
      },
    },
  },
  eventos: {
    guildMemberUpdate: async (antes, depois) => {
      if (antes.partial || antes.roles.cache.size !== depois.roles.cache.size || !antes.roles.cache.equals(depois.roles.cache)) await aplicar(depois);
    },
  },
};
