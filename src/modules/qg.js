// Central de Comando: a porta de entrada da administração (/kodafive).
const { SlashCommandBuilder, PermissionFlagsBits, InteractionContextType } = require('discord.js');
const kit = require('../ui/kit');
const T = require('../ui/theme');
const cfgRepo = require('../repo/config');
const db = require('../core/db');
const { env } = require('../core/env');

// Ordem e descrição dos módulos no menu da Central
const MENU = [
  ['rh', 'Fichas, aprovação e ranking de recrutadores'],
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

async function home(ctx) {
  const cfg = await ctx.cfg();
  const premium = await cfgRepo.premium(cfg);
  const itens = await checklist(cfg);
  const feitos = itens.filter(i => i[1]).length;
  const saude = require('./saude');
  const nota = await saude.calcular(ctx.gid, cfg).catch(() => null);
  const pendentes = itens.filter(i => !i[1]).slice(0, 3);
  const nome = cfg.nome_faccao && cfg.nome_faccao !== 'Nossa Facção' ? cfg.nome_faccao : ctx.guild?.name;

  const opcoes = MENU.map(([id, desc, vip]) => ({
    rotulo: T.MODULOS[id].nome + (vip && !premium ? ' 🔒' : ''),
    valor: id, descricao: desc, emoji: id,
  }));
  opcoes.push({ rotulo: T.MODULOS.vip.nome, valor: 'vip', descricao: premium ? 'Plano ativo e validade' : 'Conheça e ative o Premium', emoji: 'vip' });

  return kit.msg(kit.painel('qg', [
    ...kit.cabecalho('qg', nome || 'Central de Comando', `Central de Comando da facção • plano ${premium ? '**Premium** 💎' : '**Essencial**'}`),
    kit.sep(),
    kit.secao([
      kit.campo('Implantação', `${kit.barra(feitos, itens.length)}  ${feitos}/${itens.length}`),
      pendentes.length ? `-# Próximo passo: ${pendentes.map(p => p[0]).join(' • ')}` : '-# Tudo configurado. Operação pronta.',
    ], ctx.guild?.iconURL() ? kit.thumb(ctx.guild.iconURL({ size: 256 })) : kit.thumb(T.asset('logo/kodafive-icone.png'))),
    nota ? kit.texto(kit.campo(`${T.e('saude')} Índice de Saúde`, `${saudeSelo(nota.nota)} **${nota.nota}/100** — ${nota.resumo}`)) : null,
    kit.sep(),
    kit.linha(kit.menu({ id: 'qg:ir', placeholder: 'Abrir módulo…', opcoes })),
    kit.linha(
      kit.botao({ id: 'qg:faccao', rotulo: 'Nome da facção', emoji: 'editar' }),
      kit.botao({ id: 'saude:painel', rotulo: 'Ver diagnóstico', emoji: 'saude' }),
      kit.botao({ id: 'qg:home', emoji: 'atualizar' }),
    ),
    kit.rodape(`v${env.version}`),
  ]), { efemero: true });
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

module.exports = {
  nome: 'qg',
  home, abrir, saudeSelo,
  comandos: [{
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
