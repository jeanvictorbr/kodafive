// Central de Comando: a porta de entrada da administração (/kodafive).
const { SlashCommandBuilder, PermissionFlagsBits, InteractionContextType } = require('discord.js');
const kit = require('../ui/kit');
const T = require('../ui/theme');
const cfgRepo = require('../repo/config');
const db = require('../core/db');
const { env } = require('../core/env');
const { topoVivo } = require('../ui/topo');

// Ordem e descrição dos módulos no menu da Central
const MENU = [
  ['arquiteto', 'Monta canais, cargos e permissões com prévia'],
  ['rh','Fichas, aprovação e ranking de recrutadores'],
  ['ponto', 'Entrada, saída e horas trabalhadas'],
  ['farm', 'Metas, entregas com print e vitrine'],
  ['plantao', 'Escala de cobertura da liderança'],
  ['tribunal', 'Multas, advertências, suspensões e expulsões'],
  ['rede', 'Alerta de traidores entre facções da rede'],
  ['xp', 'Patentes por atividade no servidor'],
  ['promocao', 'Metas por cargo e promoção em 1 clique', true],
  ['tags', 'Prefixo automático no apelido por cargo'],
  ['alerta', 'Convocação por mensagem direta'],
  ['saude', 'Nota de 0 a 100 da sua facção', false],
  ['boletim', 'Relatório automático toda segunda', true],
  ['organo', 'Hierarquia viva da facção', true],
  ['expurgo', 'Remoção automática de inativos', true],
  ['faq', 'Respostas automáticas por palavra-chave', true],
  ['aliancas', 'Painel público de alianças e rivais', true],
  ['sugestoes', 'Sugestões com análise da liderança', true],
  ['identidade', 'Nome, foto, banner e bio do bot só no seu servidor', true],
];

// Checklist de implantação: o que falta para a facção rodar redonda
async function checklist(cfg) {
  const metas = await db.one('SELECT COUNT(*)::int AS n FROM meta_farm_config WHERE guild_id = $1', [cfg.guild_id]);
  return [
    ['Recrutamento: canal de fichas', !!cfg.canal_rh_id, 'rh'],
    ['Recrutamento: cargo de aprovado', !!cfg.cargo_aprovado_id, 'rh'],
    ['Bate-ponto: canal de relatórios', !!cfg.canal_ponto_id, 'ponto'],
    ['Farm: pelo menos uma meta', (metas?.n || 0) > 0, 'farm'],
    ['Tribunal: cargo de juízes', !!cfg.cargo_tribunal_id, 'tribunal'],
    ['Tribunal: canal de registros', !!cfg.canal_log_tribunal_id, 'tribunal'],
    ['Plantão: canal da escala', !!cfg.plantao_msg_canal_id || !!cfg.canal_plantao_id, 'plantao'],
    ['Suspensão: cargo de suspenso', !!cfg.cargo_suspenso_id, 'tribunal'],
  ];
}

// Números do topo da Central: tudo em uma ida ao banco, nunca derruba o painel
async function numerosCentral(gid) {
  const r = await db.one(`SELECT
      (SELECT COUNT(*)::int FROM bate_ponto WHERE guild_id = $1 AND status = 'aberto') AS servico,
      (SELECT COUNT(*)::int FROM recrutamento WHERE guild_id = $1 AND status = 'pendente') AS fichas,
      (SELECT COUNT(*)::int FROM conduta WHERE guild_id = $1 AND data > NOW() - INTERVAL '30 days') AS punicoes`, [gid]).catch(() => null);
  return r || { servico: '—', fichas: '—', punicoes: '—' };
}

async function home(ctx) {
  const cfg = await ctx.cfg();
  const premium = await cfgRepo.premium(cfg);
  const itens = await checklist(cfg);
  const feitos = itens.filter(i => i[1]).length;
  const saude = require('./saude');
  const [nota, n] = await Promise.all([saude.calcular(ctx.gid, cfg).catch(() => null), numerosCentral(ctx.gid)]);
  const pendentes = itens.filter(i => !i[1]);
  const nome = cfg.nome_faccao && cfg.nome_faccao !== 'Nossa Facção' ? cfg.nome_faccao : ctx.guild?.name;
  const producao = nota?.partes?.find(p => p.nome === 'Produção');

  const opcoes = MENU.map(([id, desc, vip]) => ({
    rotulo: T.MODULOS[id].nome + (vip && !premium ? ' 🔒' : ''),
    valor: id, descricao: desc, emoji: id,
  }));
  opcoes.push({ rotulo: T.MODULOS.vip.nome, valor: 'vip', descricao: premium ? 'Plano ativo e validade' : 'Conheça e ative o Premium', emoji: 'vip' });

  const resumo = nota ? `${nota.resumo[0].toUpperCase()}${nota.resumo.slice(1)}.` : 'Central de Comando da facção.';
  const t = await topoVivo(ctx.guild, 'qg', {
    titulo: nome || 'Central de Comando',
    kicker: `Central de Comando • ${premium ? 'Premium' : 'Essencial'}`,
    nota: nota?.nota ?? null,
    sub: `${resumo} ${feitos} de ${itens.length} passos da implantação feitos.`,
    kpis: [
      { rotulo: 'Em serviço agora', valor: n.servico, tom: n.servico > 0 ? 'ok' : null },
      { rotulo: 'Fichas aguardando', valor: n.fichas, tom: n.fichas > 0 ? 'alerta' : null },
      { rotulo: 'Farm do ciclo', valor: producao && !/nenhuma/.test(producao.det) ? `${Math.round((producao.pts / producao.max) * 100)}%` : '—' },
      { rotulo: 'Punições 30d', valor: n.punicoes },
    ],
  });
  // topo vivo: o checklist vira barra na imagem; aqui embaixo vão os próximos passos clicáveis
  const passos = [...new Map(pendentes.map(p => [p[2], p])).values()].slice(0, 3);
  return { ...kit.msg(kit.painel('qg', [
    ...t.itens,
    kit.sep(),
    pendentes.length
      ? kit.texto(`### ${kit.selo('amarelo')} Implantação ${feitos}/${itens.length}\n${pendentes.slice(0, 4).map(p => `${kit.selo('vermelho')} ${p[0]}`).join('\n')}${pendentes.length > 4 ? `\n-# e mais ${pendentes.length - 4}` : ''}`)
      : kit.texto(`### ${kit.selo('verde')} Implantação completa\n-# Tudo configurado. Operação pronta.`),
    passos.length ? kit.linha(...passos.map(p => kit.botao({ id: `qg:abrir:${p[2]}`, rotulo: `Configurar ${T.MODULOS[p[2]].nome}`.slice(0, 80), emoji: p[2] }))) : null,
    nota ? kit.texto(`-# ${T.e('saude')} Índice de Saúde **${nota.nota}/100** • ${nota.resumo}`) : null,
    kit.sep(),
    kit.linha(kit.menu({ id: 'qg:ir', placeholder: 'Abrir módulo…', opcoes })),
    kit.linha(
      kit.botao({ id: 'qg:faccao', rotulo: 'Nome da facção', emoji: 'editar' }),
      kit.botao({ id: 'saude:painel', rotulo: 'Ver diagnóstico', emoji: 'saude' }),
      kit.botao({ id: 'permissoes:painel', rotulo: 'Permissões do bot', emoji: 'permissoes' }),
      kit.botao({ id: 'novidades:ver:0:qg', rotulo: `Novidades v${env.version}`, emoji: 'novidades' }),
      kit.botao({ id: 'qg:home', emoji: 'atualizar' }),
    ),
    kit.rodape(`v${env.version}`),
  ]), { efemero: true }), ...t.anexo };
}

const saudeSelo = (n) => (n >= 80 ? '🟢' : n >= 55 ? '🟡' : n >= 30 ? '🟠' : '🔴');

function moduloPorNome(nome) {
  return require('../core/router').modulos.find(m => m.nome === nome);
}

async function abrir(ctx, nome) {
  const mod = moduloPorNome(nome);
  if (!mod?.painel) return ctx.atualizar(await home(ctx));
  const def = MENU.find(m => m[0] === nome);
  if (def?.[2] && !(await ctx.premium())) return ctx.responder(require('./vip').oferta());
  return ctx.atualizar(await mod.painel(ctx));
}

// Ajuda pública: o primeiro comando que quem acabou de adicionar o bot (ou o avaliador de uma lista) procura
function ajuda() {
  return kit.msg(kit.painel('qg', [
    kit.texto([
      `# ${T.e('qg')} ${T.MARCA.nome}`,
      'Sistema de gestão para facções e organizações de RP (FiveM), todo dentro do Discord.',
      '-# Management system for FiveM roleplay factions. The bot interface is in Brazilian Portuguese.',
    ].join('\n')),
    kit.sep(),
    kit.texto([
      '### Comandos / Commands',
      '`/kodafive` Central de Comando (administração) • *admin control center*',
      '`/perfil` Patente, XP, horas e farm de um membro • *member card*',
      '`/rede` Seu registro na Rede KodaFive • *your network record*',
      '`/buscar` Busca de mensagens (liderança) • *message search*',
      '`/novidades` Tudo o que mudou no bot • *changelog*',
      '`/ajuda` Esta tela • *this screen*',
    ].join('\n')),
    kit.sep(),
    kit.texto('### Como começar\nUm administrador usa `/kodafive` e segue os passos de implantação.\n-# An administrator runs `/kodafive` and follows the setup steps.'),
    kit.linha(
      kit.botao({ id: 'novidades:ver:0:ajuda', rotulo: `Novidades v${env.version}`, emoji: 'novidades', estilo: 'primario' }),
      kit.botao({ url: T.MARCA.site, rotulo: 'Suporte / Support', emoji: { name: '💬' } }),
    ),
    kit.rodape(`v${env.version}`),
  ]), { efemero: true });
}

module.exports = {
  nome: 'qg',
  home, abrir, saudeSelo, ajuda,
  comandos: [{
    perm: 'publico',
    dados: new SlashCommandBuilder().setName('ajuda').setDescription('Ajuda e comandos do KodaFive. / Help and commands.')
      .setContexts(InteractionContextType.Guild),
    run: async (ctx) => ctx.responder(ajuda()),
  }, {
    perm: 'admin',
    dados: new SlashCommandBuilder().setName('kodafive').setDescription('Abre a Central de Comando da facção.')
      .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild).setContexts(InteractionContextType.Guild),
    run: async (ctx) => ctx.responder(await home(ctx)),
  }],
  rotas: {
    home: { run: async (ctx) => ctx.atualizar(await home(ctx)) },
    ir: { run: (ctx) => abrir(ctx, ctx.valores[0]) },
    abrir: { run: (ctx, [m]) => abrir(ctx, m) },
    // Rota genérica: menus de canal/cargo gravam direto na configuração
    cfg: {
      run: async (ctx, [coluna, modulo]) => {
        if (!cfgRepo.COLUNAS.has(coluna)) return ctx.erro('Configuração inválida.');
        const valor = ctx.valores[0] || null;
        await cfgRepo.salvar(ctx.gid, { [coluna]: valor });
        cfgRepo.auditar(ctx.gid, ctx.uid, `cfg.${coluna}`, valor);
        const mod = moduloPorNome(modulo);
        if (mod?.aoConfigurar) await mod.aoConfigurar(ctx, coluna, valor);
        return abrir(ctx, modulo);
      },
    },
    faccao: {
      abreModal: true,
      run: async (ctx) => {
        const cfg = await ctx.cfg();
        return ctx.modal(kit.modal({ id: 'qg:faccao_ok', titulo: 'Identidade da facção', campos: [
          kit.campoTexto({ id: 'nome', rotulo: 'Nome da facção', max: 60, valor: cfg.nome_faccao === 'Nossa Facção' ? '' : cfg.nome_faccao, placeholder: 'Ex.: Família Corleone' }),
        ] }));
      },
    },
    faccao_ok: {
      run: async (ctx) => {
        await cfgRepo.salvar(ctx.gid, { nome_faccao: ctx.campo('nome') || 'Nossa Facção' });
        return ctx.atualizar(await home(ctx));
      },
    },
  },
};
