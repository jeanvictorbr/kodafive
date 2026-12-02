// Painel do desenvolvedor (/dev): números do bot, servidores, Premium, chaves e backup.
const crypto = require('crypto');
const { SlashCommandBuilder, InteractionContextType } = require('discord.js');
const db = require('../core/db');
const kit = require('../ui/kit');
const nav = require('../ui/nav');
const T = require('../ui/theme');
const cfgRepo = require('../repo/config');
const { env } = require('../core/env');
const { ts, duracao } = require('../core/time');
const { webhook } = require('../core/log');

const ALFABETO = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // sem 0/O/1/I
function gerarChave() {
  const b = crypto.randomBytes(15);
  const s = [...b].map(x => ALFABETO[x % ALFABETO.length]).join('');
  return `KODA-${s.slice(0, 5)}-${s.slice(5, 10)}-${s.slice(10, 15)}`;
}

async function inicio(ctx) {
  const c = ctx.client;
  const [vip, keys, gratis, rede] = await Promise.all([
    db.one("SELECT COUNT(*)::int AS n FROM server_config WHERE is_vip = true AND (vip_expira_em IS NULL OR vip_expira_em > NOW())"),
    db.one('SELECT COUNT(*) FILTER (WHERE NOT usada)::int AS livres, COUNT(*)::int AS total FROM vip_keys'),
    cfgRepo.global('modo_gratuito'),
    db.one(`SELECT (SELECT COUNT(*)::int FROM rede_membros WHERE ativo AND NOT bloqueado) AS faccoes,
      (SELECT COUNT(*)::int FROM rede_contestacoes WHERE status = 'pendente') AS pendentes`),
  ]);
  const membros = c.guilds.cache.reduce((s, g) => s + (g.memberCount || 0), 0);
  const mem = process.memoryUsage();
  return kit.msg(kit.painel('dev', [
    ...kit.cabecalho('dev', 'Painel do Desenvolvedor', `KodaFive v${env.version} • online ${ts(new Date(Date.now() - process.uptime() * 1000), 'R')}`),
    kit.sep(),
    kit.texto([
      `🏠 **${kit.num(c.guilds.cache.size)}** servidores • 👥 **${kit.num(membros)}** membros`,
      `💎 **${vip.n}** com Premium • 🔑 **${keys.livres}** chaves livres (de ${keys.total})`,
      `🧠 ${Math.round(mem.rss / 1048576)} MB de RAM • 📶 ${c.ws.ping} ms • ⏱️ ${duracao(process.uptime() * 1000)} no ar`,
      `🎁 Modo gratuito: ${gratis === 'true' ? '**ligado** (Premium liberado para todos)' : 'desligado'}`,
      `🌐 Rede: **${rede.faccoes}** facções${rede.pendentes ? ` • 📝 **${rede.pendentes}** contestações esperando você` : ''}`,
      (() => { const r = require('../ui/paineis').estado(); return `🖼️ Imagens: **${kit.num(r.feitos)}** feitas • ${r.naFila} na fila${r.recusados || r.falhas ? ` • ⚠️ ${r.recusados} saíram em texto, ${r.falhas} falhas` : ''}`; })(),
    ].join('\n')),
    kit.sep(),
    kit.linha(
      kit.botao({ id: 'dev:servidores:0', rotulo: 'Servidores', emoji: { name: '🏠' } }),
      kit.botao({ id: 'dev:chaves', rotulo: 'Gerar chaves', estilo: 'sucesso', emoji: { name: '🔑' } }),
      kit.botao({ id: 'dev:gratis', rotulo: gratis === 'true' ? 'Desligar modo grátis' : 'Ligar modo grátis', estilo: gratis === 'true' ? 'perigo' : 'secundario', emoji: { name: '🎁' } }),
      kit.botao({ id: 'dev:inicio', emoji: 'atualizar' }),
    ),
    kit.linha(
      kit.botao({ id: 'dev:exportar', rotulo: 'Exportar backup', emoji: { name: '📦' } }),
      kit.botao({ id: 'dev:importar', rotulo: 'Importar backup', emoji: { name: '📥' } }),
      kit.botao({ id: 'rede:dev', rotulo: rede.pendentes ? `Rede (${rede.pendentes} contestações)` : 'Rede', estilo: rede.pendentes ? 'primario' : 'secundario', emoji: 'rede' }),
      kit.botao({ id: 'lab:inicio', rotulo: 'Laboratório', emoji: { name: '🧪' } }),
      kit.botao({ id: 'divulgar:inicio', rotulo: 'Divulgação', estilo: 'primario', emoji: { name: '📣' } }),
    ),
  ]), { efemero: true });
}

async function servidores(ctx, pagina) {
  const lista = [...ctx.client.guilds.cache.values()].sort((a, b) => b.memberCount - a.memberCount);
  const vips = new Map((await db.rows('SELECT guild_id, vip_expira_em FROM server_config WHERE is_vip = true')).map(v => [v.guild_id, v]));
  const p = nav.paginar(lista, pagina, 10);
  return kit.msg(kit.painel('dev', [
    kit.texto(`## 🏠 Servidores • ${lista.length}`),
    kit.sep(),
    kit.texto(p.itens.map(g => `${vips.has(g.id) ? '💎' : '▫️'} **${g.name}** • ${kit.num(g.memberCount)} membros\n-# \`${g.id}\`${vips.get(g.id)?.vip_expira_em ? ` • Premium até ${ts(vips.get(g.id).vip_expira_em, 'd')}` : vips.has(g.id) ? ' • Premium vitalício' : ''}`).join('\n') || '-# nenhum'),
    kit.linha(kit.menu({ id: 'dev:servidor', placeholder: 'Gerenciar servidor…', opcoes: p.itens.map(g => ({ rotulo: g.name, valor: g.id, descricao: `${g.memberCount} membros` })) })),
    nav.botoesPagina('dev:servidores', p.pagina, p.total),
    kit.linha(kit.botao({ id: 'dev:inicio', rotulo: 'Voltar', emoji: 'voltar' })),
  ]));
}

async function servidor(ctx, gid) {
  const g = ctx.client.guilds.cache.get(gid);
  const cfg = await cfgRepo.obter(gid);
  const ativo = cfg.is_vip && (!cfg.vip_expira_em || new Date(cfg.vip_expira_em) > new Date());
  return kit.msg(kit.painel('dev', [
    kit.secao([`## ${g?.name || gid}`, `\`${gid}\` • ${kit.num(g?.memberCount)} membros\n${ativo ? `💎 Premium ${cfg.vip_expira_em ? `até ${ts(cfg.vip_expira_em, 'f')}` : 'vitalício'} (${cfg.vip_origem || 'key'})` : '▫️ Essencial'}`],
      kit.thumb(g?.iconURL({ size: 128 }) || T.asset('logo/kodafive-icone.png'))),
    kit.linha(kit.menu({ id: `dev:dar:${gid}`, placeholder: 'Dar Premium…', opcoes: [[7, '7 dias'], [30, '30 dias'], [90, '90 dias'], [365, '1 ano'], [0, 'Vitalício']].map(([d, r]) => ({ rotulo: r, valor: String(d) })) })),
    kit.linha(
      kit.botao({ id: `dev:tirar:${gid}`, rotulo: 'Remover Premium', estilo: 'perigo', desativado: !ativo }),
      kit.botao({ id: 'dev:servidores:0', rotulo: 'Voltar', emoji: 'voltar' }),
    ),
  ]));
}

async function exportar(gid) {
  const [sc, tags, metas, faq, al, exp, sug] = await Promise.all([
    db.one('SELECT * FROM server_config WHERE guild_id = $1', [gid]),
    db.rows('SELECT cargo_id, tag FROM cargo_tags WHERE guild_id = $1', [gid]),
    db.rows('SELECT item_nome, meta_quantidade, ciclo FROM meta_farm_config WHERE guild_id = $1', [gid]),
    db.rows('SELECT palavra_chave, resposta FROM auto_resposta WHERE guild_id = $1', [gid]),
    db.rows('SELECT nome, tipo, descricao, icone_url, servidor_id, posicao FROM aliancas WHERE guild_id = $1', [gid]),
    db.one('SELECT * FROM config_expurgo WHERE guild_id = $1', [gid]),
    db.one('SELECT * FROM config_sugestao WHERE guild_id = $1', [gid]),
  ]);
  return { version: 2, guild_id: gid, exportado_em: new Date().toISOString(), server_config: sc, cargo_tags: tags, metas_farm: metas, auto_resposta: faq, aliancas: al, config_expurgo: exp, config_sugestao: sug };
}

// Importa configurações (v1 ou v2). Nunca copia Premium nem IDs de mensagens.
async function importar(gid, d) {
  const BLOQ = new Set(['is_vip', 'vip_expira_em', 'vip_origem', 'vip_doado_por', 'vip_doado_em', 'msg_vitrine_farm', 'msg_vitrine_id', 'plantao_msg_id', 'ponto_msg_id', 'organograma_msg_id', 'boletim_ultimo', 'farm_ciclo_inicio']);
  let n = 0;
  if (d.server_config) {
    const patch = Object.fromEntries(Object.entries(d.server_config).filter(([k, v]) => cfgRepo.COLUNAS.has(k) && !BLOQ.has(k) && v !== null && v !== undefined));
    await cfgRepo.salvar(gid, patch); n++;
  }
  for (const t of d.cargo_tags || []) { await db.query('INSERT INTO cargo_tags (guild_id, cargo_id, tag) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING', [gid, t.cargo_id, t.tag]); n++; }
  for (const m of d.metas_farm || []) { await db.query('INSERT INTO meta_farm_config (guild_id, item_nome, meta_quantidade) VALUES ($1,$2,$3)', [gid, m.item_nome, m.meta_quantidade]); n++; }
  for (const f of d.auto_resposta || []) { await db.query('INSERT INTO auto_resposta (guild_id, palavra_chave, resposta) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING', [gid, f.palavra_chave, f.resposta]); n++; }
  for (const a of d.aliancas || []) { await db.query('INSERT INTO aliancas (guild_id, nome, tipo, descricao, icone_url, servidor_id, posicao) VALUES ($1,$2,$3,$4,$5,$6,$7)', [gid, a.nome, a.tipo || 'alianca', a.descricao || '', a.icone_url || '', a.servidor_id || '', a.posicao || 0]); n++; }
  if (d.config_expurgo) {
    const e = d.config_expurgo;
    await db.query(`INSERT INTO config_expurgo (guild_id, ativo, dias_sem_ponto, dias_sem_farm, cargo_manter_id, cargo_remover_id, cargo_aplicar_id, canal_log_id, aviso_dias)
      VALUES ($1,false,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT (guild_id) DO UPDATE SET dias_sem_ponto=$2, dias_sem_farm=$3, cargo_manter_id=$4, cargo_remover_id=$5, cargo_aplicar_id=$6, canal_log_id=$7, aviso_dias=$8`,
    [gid, e.dias_sem_ponto ?? 30, e.dias_sem_farm ?? 30, e.cargo_manter_id || '', e.cargo_remover_id || '', e.cargo_aplicar_id || '', e.canal_log_id || '', e.aviso_dias ?? 5]); n++;
  }
  return n;
}

module.exports = {
  nome: 'dev',
  gerarChave, exportar, importar,
  comandos: [{
    perm: 'dev',
    dados: new SlashCommandBuilder().setName('dev').setDescription('Painel do desenvolvedor do KodaFive.').setContexts(InteractionContextType.Guild),
    run: async (ctx) => ctx.responder(await inicio(ctx)),
  }],
  rotas: {
    inicio: { perm: 'dev', run: async (ctx) => ctx.atualizar(await inicio(ctx)) },
    servidores: { perm: 'dev', run: async (ctx, [p]) => ctx.atualizar(await servidores(ctx, +p || 0)) },
    servidor: { perm: 'dev', run: async (ctx) => ctx.atualizar(await servidor(ctx, ctx.valores[0])) },
    dar: {
      perm: 'dev',
      run: async (ctx, [gid]) => {
        const dias = +ctx.valores[0];
        await cfgRepo.salvar(gid, { is_vip: true, vip_expira_em: dias ? new Date(Date.now() + dias * 86_400_000) : null, vip_origem: 'doacao', vip_doado_por: ctx.uid, vip_doado_em: new Date() });
        webhook({ title: 'Premium doado', color: 0xFACC15, description: `\`${gid}\` • ${dias ? `${dias} dias` : 'vitalício'} por <@${ctx.uid}>` });
        return ctx.atualizar(await servidor(ctx, gid));
      },
    },
    tirar: {
      perm: 'dev',
      run: async (ctx, [gid]) => {
        await cfgRepo.salvar(gid, { is_vip: false, vip_expira_em: null });
        return ctx.atualizar(await servidor(ctx, gid));
      },
    },
    gratis: {
      perm: 'dev',
      run: async (ctx) => {
        const atual = (await cfgRepo.global('modo_gratuito')) === 'true';
        await cfgRepo.salvarGlobal('modo_gratuito', String(!atual));
        return ctx.atualizar(await inicio(ctx));
      },
    },
    chaves: {
      perm: 'dev', abreModal: true,
      run: (ctx) => ctx.modal(kit.modal({ id: 'dev:chaves_ok', titulo: 'Gerar chaves Premium', campos: [
        kit.campoTexto({ id: 'qtd', rotulo: 'Quantidade de chaves (1 a 50)', max: 2, valor: '1' }),
        kit.campoEscolha({ id: 'dias', rotulo: 'Validade do Premium', opcoes: [['7', '7 dias'], ['30', '30 dias'], ['90', '90 dias'], ['365', '1 ano'], ['0', 'Vitalício']].map(([v, r], i) => ({ valor: v, rotulo: r, padrao: i === 1 })) }),
        kit.campoTexto({ id: 'usos', rotulo: 'Usos por chave', max: 3, valor: '1' }),
      ] })),
    },
    chaves_ok: {
      perm: 'dev', modo: 'reply',
      run: async (ctx) => {
        const qtd = Math.min(50, Math.max(1, parseInt(ctx.campo('qtd'), 10) || 1));
        const dias = parseInt(ctx.escolha('dias') || '30', 10);
        const usos = Math.min(999, Math.max(1, parseInt(ctx.campo('usos'), 10) || 1));
        const chaves = Array.from({ length: qtd }, gerarChave);
        for (const k of chaves) await db.query('INSERT INTO vip_keys (key, dias_validade, usos_max) VALUES ($1,$2,$3)', [k, dias, usos]);
        return ctx.responder(kit.msg(kit.painel('vip', [
          kit.texto(`## 🔑 ${qtd} chave(s) • ${dias ? `${dias} dias` : 'vitalício'} • ${usos} uso(s)`),
          kit.texto(`\`\`\`\n${chaves.join('\n')}\n\`\`\``),
          kit.texto('-# Ativação: /kodafive › KodaFive Premium › Ativar chave'),
        ]), { efemero: true }));
      },
    },
    exportar: {
      perm: 'dev',
      run: (ctx) => ctx.atualizar(kit.msg(kit.painel('dev', [
        kit.texto('## 📦 Exportar backup\nEscolha o servidor (padrão: este).'),
        kit.linha(kit.botao({ id: `dev:exportar_ok:${ctx.gid}`, rotulo: 'Exportar este servidor', estilo: 'primario' }), kit.botao({ id: 'dev:inicio', rotulo: 'Voltar', emoji: 'voltar' })),
      ]))),
    },
    exportar_ok: {
      perm: 'dev', modo: 'reply',
      run: async (ctx, [gid]) => {
        const dados = await exportar(gid);
        await ctx.adiar('reply');
        return ctx.i.editReply({ content: `Backup de \`${gid}\` (configurações, sem Premium).`, files: [{ attachment: Buffer.from(JSON.stringify(dados, null, 2)), name: `kodafive-backup-${gid}.json` }] });
      },
    },
    importar: {
      perm: 'dev', abreModal: true,
      run: (ctx) => ctx.modal(kit.modal({ id: 'dev:importar_ok', titulo: 'Importar backup', campos: [
        kit.campoArquivo({ id: 'arquivo', rotulo: 'Arquivo .json do backup', tipos: '.json' }),
        kit.campoTexto({ id: 'destino', rotulo: 'ID do servidor de destino', max: 22, valor: ctx.gid }),
      ] })),
    },
    importar_ok: {
      perm: 'dev', modo: 'reply',
      run: async (ctx) => {
        const arq = ctx.arquivos('arquivo')[0];
        const destino = ctx.campo('destino').replace(/\D/g, '');
        if (!arq || !destino) return ctx.erro('Envie o arquivo e o ID do servidor.');
        if (arq.size > 2_000_000) return ctx.erro('Arquivo grande demais para um backup.');
        let dados;
        try { dados = await (await fetch(arq.url, { signal: AbortSignal.timeout(10_000) })).json(); } catch { return ctx.erro('Não consegui ler o arquivo. Confirme que é um .json de backup do KodaFive.'); }
        const n = await importar(destino, dados);
        return ctx.ok(`Backup importado em \`${destino}\`: **${n}** itens.\n-# Premium e mensagens publicadas não são copiados.`);
      },
    },
  },
};
