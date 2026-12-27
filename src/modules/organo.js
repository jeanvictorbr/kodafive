// Organograma vivo (Premium, exclusivo): a hierarquia da facção num painel que se atualiza sozinho quando cargos mudam.
const kit = require('../ui/kit');
const { topoVivo } = require('../ui/topo');
const nav = require('../ui/nav');
const T = require('../ui/theme');
const cfgRepo = require('../repo/config');
const dc = require('../core/discord');

const cargosDe = (cfg) => (Array.isArray(cfg.organograma_cargos) ? cfg.organograma_cargos : []);

async function publico(guild, cfg) {
  const ids = cargosDe(cfg);
  const membros = await dc.todosMembros(guild);
  const cargos = ids.map(id => guild.roles.cache.get(id)).filter(Boolean).sort((a, b) => b.position - a.position);
  const usados = new Set();
  const blocos = cargos.map((r, i) => {
    // cada membro aparece só no cargo mais alto que tem
    const lista = [...membros.values()].filter(m => !m.user.bot && m.roles.cache.has(r.id) && !usados.has(m.id));
    lista.forEach(m => usados.add(m.id));
    const nomes = lista.slice(0, 25).map(m => `<@${m.id}>`).join(' ') + (lista.length > 25 ? ` e mais ${lista.length - 25}` : '');
    return kit.texto(`${i === 0 ? '👑' : i === 1 ? '⭐' : '▸'} **${r.name}** • ${lista.length}\n${nomes || '-# vago'}`);
  });
  return kit.msg(kit.painel('organo', [
    kit.galeria(T.banner('organo')),
    kit.texto(`# ${T.e('organo')} Hierarquia\n**${cfg.nome_faccao && cfg.nome_faccao !== 'Nossa Facção' ? cfg.nome_faccao : guild.name}** • ${usados.size} membros`),
    kit.sep(),
    ...(blocos.length ? blocos : [kit.texto('-# Nenhum cargo configurado.')]),
    kit.rodape('atualiza sozinho quando os cargos mudam'),
  ]));
}

const pendentes = new Map();
function atualizar(client, gid, atraso = 30_000) {
  if (pendentes.has(gid)) return;
  pendentes.set(gid, setTimeout(async () => {
    pendentes.delete(gid);
    const cfg = await cfgRepo.obter(gid);
    const g = client.guilds.cache.get(gid);
    if (!g || !cfg.organograma_canal_id || !(await cfgRepo.premium(cfg))) return;
    const m = await dc.publicarOuEditar(client, cfg.organograma_canal_id, cfg.organograma_msg_id, await publico(g, cfg));
    if (m && m.id !== cfg.organograma_msg_id) await cfgRepo.salvar(gid, { organograma_msg_id: m.id });
  }, atraso));
}

async function painel(ctx) {
  const cfg = await ctx.cfg();
  const ids = cargosDe(cfg);
  const contagem = await dc.contagemCargos(ctx.guild);
  const ocupantes = ids.reduce((a, id) => a + (contagem?.[id] ?? ctx.guild?.roles?.cache?.get(id)?.members?.size ?? 0), 0);
  const t = await topoVivo(ctx.guild, 'organo', {
    titulo: 'Organograma', sub: 'Escolha os cargos da hierarquia. O painel público lista quem ocupa cada posto e se atualiza sozinho.',
    kpis: [
      { rotulo: 'Cargos na hierarquia', valor: ids.length },
      { rotulo: 'Membros nos postos', valor: ocupantes },
    ],
    ajustes: [
      { rotulo: 'Cargos da hierarquia', ok: ids.length > 0 },
      { rotulo: 'Publicar o painel', ok: !!cfg.organograma_canal_id },
    ],
  });
  return { ...kit.msg(kit.painel('organo', [
    ...t.itens,
    kit.sep(),
    kit.texto(`${kit.campo('Cargos na hierarquia', ids.length ? ids.map(id => `<@&${id}>`).join(' ') : '`nenhum`')}\n${kit.campo('Painel público', cfg.organograma_canal_id ? `<#${cfg.organograma_canal_id}>` : '`não publicado`')}`),
    kit.sep(),
    kit.linha(kit.menuCargo({ id: 'organo:cargos', placeholder: 'Cargos da hierarquia (até 15)', min: 1, max: 15, padrao: ids })),
    nav.voltar([kit.botao({ id: 'organo:publicar', rotulo: 'Publicar painel', estilo: 'primario', emoji: 'publicar', desativado: !ids.length })]),
  ]), { efemero: true }), ...t.anexo };
}

// Publica o organograma num canal e guarda onde está (botão "Publicar" e Arquiteto)
async function publicarEm(guild, canalId) {
  const m = await dc.enviar(guild.client, canalId, await publico(guild, await cfgRepo.obter(guild.id)));
  if (m) await cfgRepo.salvar(guild.id, { organograma_canal_id: m.channelId, organograma_msg_id: m.id });
  return m;
}

module.exports = {
  nome: 'organo',
  painel, publicarEm,
  rotas: {
    cargos: {
      vip: true,
      run: async (ctx) => {
        await cfgRepo.salvar(ctx.gid, { organograma_cargos: ctx.valores });
        atualizar(ctx.client, ctx.gid, 2000);
        return ctx.atualizar(await painel(ctx));
      },
    },
    publicar: {
      vip: true,
      run: (ctx) => ctx.atualizar(kit.msg(kit.painel('organo', [
        kit.texto(`## ${T.e('publicar')} Publicar organograma`),
        kit.linha(kit.menuCanal({ id: 'organo:publicar_ok', placeholder: 'Canal público' })),
        nav.voltarModulo('organo'),
      ]))),
    },
    publicar_ok: {
      unico: (ctx) => ctx.valores[0],
      vip: true,
      run: async (ctx) => {
        await ctx.adiar('update');
        const falta = ctx.faltaNoCanal(ctx.valores[0]); if (falta) return ctx.erro(falta, { titulo: 'O bot não consegue publicar aí' });
        const m = await publicarEm(ctx.guild, ctx.valores[0]);
        if (!m) return ctx.erro('Não consegui publicar nesse canal. Confira as permissões do bot.');
        ctx.feito(`Organograma publicado em <#${m.channelId}>.`);
        await ctx.atualizar(await painel(ctx));
        return ctx.ok(`Organograma publicado em <#${m.channelId}>.`);
      },
    },
  },
  eventos: {
    guildMemberUpdate: async (antes, depois) => {
      if (!antes.partial && antes.roles.cache.equals(depois.roles.cache)) return;
      const cfg = await cfgRepo.obter(depois.guild.id);
      if (!cfg.organograma_msg_id) return;
      const ids = cargosDe(cfg);
      const mudou = ids.some(id => antes.partial || antes.roles.cache.has(id) !== depois.roles.cache.has(id));
      if (mudou) atualizar(depois.client, depois.guild.id);
    },
    guildMemberRemove: async (m) => {
      const cfg = await cfgRepo.obter(m.guild.id);
      if (cfg.organograma_msg_id) atualizar(m.client, m.guild.id);
    },
  },
};
