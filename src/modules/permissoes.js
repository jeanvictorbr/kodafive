// Permissões do bot: o que está faltando no servidor e nos canais configurados, antes de dar problema.
const kit = require('../ui/kit');
const nav = require('../ui/nav');
const permbot = require('../core/permbot');

const { P } = permbot;

// permissões do servidor e para que cada uma serve
const GERAIS = [
  [P.ViewChannel, 'Ver canal', 'ler os canais onde publica'],
  [P.SendMessages, 'Enviar mensagens', 'painéis, vitrines e avisos'],
  [P.EmbedLinks, 'Incorporar links', 'cards com link e botão'],
  [P.AttachFiles, 'Anexar arquivos', 'imagens dos painéis e do ponto'],
  [P.ReadMessageHistory, 'Ver histórico', 'editar painéis já publicados'],
  [P.ManageRoles, 'Gerenciar cargos', 'aprovar, promover e suspender'],
  [P.ManageNicknames, 'Gerenciar apelidos', 'tags de cargo e formato de apelido'],
  [P.KickMembers, 'Expulsar membros', 'tribunal e expurgo'],
  [P.BanMembers, 'Banir membros', 'tribunal'],
];

// canais que o bot usa, a coluna da configuração e se ele precisa anexar imagem ali
const CANAIS = [
  ['canal_rh_id', 'Fichas de recrutamento', false], ['canal_ponto_id', 'Relatórios do ponto', true],
  ['ponto_msg_canal_id', 'Painel do ponto', true], ['canal_log_farm_id', 'Log do farm', true],
  ['canal_vitrine_farm', 'Vitrine do farm', true], ['canal_vitrine_id', 'Diplomacia', false],
  ['canal_log_tribunal_id', 'Registros do tribunal', false], ['plantao_msg_canal_id', 'Escala de plantão', false],
  ['boletim_canal_id', 'Boletim semanal', true], ['organograma_canal_id', 'Organograma', false],
];

// cargos que o bot precisa conseguir dar/tirar (ele só mexe em cargo abaixo do dele)
const CARGOS = [['cargo_aprovado_id', 'Aprovado'], ['cargo_suspenso_id', 'Suspenso'], ['cargo_alerta_id', 'Alerta']];

function diagnostico(guild, cfg) {
  const srv = permbot.noServidor(guild, GERAIS.map(g => g[0]));
  const faltaSrv = srv ? GERAIS.filter(([b]) => srv.falta.includes(permbot.nomes([b])[0])) : [];
  const canais = CANAIS.filter(([col]) => cfg[col]).map(([col, nome, anexos]) => {
    const falta = permbot.faltaNoCanal(guild, cfg[col], { anexos });
    return { nome, id: cfg[col], falta };
  });
  const me = guild?.members?.me;
  const topo = me?.roles?.highest?.position;
  const cargos = topo == null ? [] : CARGOS.filter(([col]) => cfg[col]).map(([col, nome]) => {
    const r = guild.roles?.cache?.get?.(cfg[col]);
    return { nome, id: cfg[col], acima: r ? r.position >= topo : false };
  });
  return { srv, faltaSrv, canais, cargos };
}

async function painel(ctx) {
  const cfg = await ctx.cfg();
  const d = diagnostico(ctx.guild, cfg);
  const problemas = d.faltaSrv.length + d.canais.filter(c => c.falta?.length).length + d.cargos.filter(c => c.acima).length;
  const linhasSrv = !d.srv ? '-# Não consegui ler as permissões do bot agora.'
    : GERAIS.map(([b, nome, uso]) => (d.faltaSrv.some(f => f[0] === b) ? `⚠️ **${nome}** — falta (${uso})` : `✅ ${nome}`)).join('\n');
  const linhasCanais = d.canais.length
    ? d.canais.map(c => (c.falta == null ? `▫️ <#${c.id}> — ${c.nome} (não deu para conferir)` : c.falta.length ? `⚠️ <#${c.id}> — ${c.nome}: falta **${c.falta.join('**, **')}**` : `✅ <#${c.id}> — ${c.nome}`)).join('\n')
    : '-# Nenhum canal configurado ainda.';
  const linhasCargos = d.cargos.length
    ? d.cargos.map(c => (c.acima ? `⚠️ <@&${c.id}> (${c.nome}) está **acima** do cargo do bot: ele não consegue dar nem tirar` : `✅ <@&${c.id}> (${c.nome})`)).join('\n')
    : null;
  return kit.msg(kit.painel('permissoes', [
    kit.texto(`# 🔐 Permissões do bot\n${problemas ? `⚠️ **${problemas}** ${problemas === 1 ? 'ponto precisa' : 'pontos precisam'} de atenção.` : '✅ Tudo certo: o bot tem o que precisa.'}`),
    kit.sep(),
    kit.texto(`## No servidor\n${linhasSrv}`),
    kit.sep(),
    kit.texto(`## Nos canais configurados\n${linhasCanais}`),
    linhasCargos ? kit.sep() : null,
    linhasCargos ? kit.texto(`## Cargos\n${linhasCargos}\n-# Arraste o cargo do KodaFive para cima dos cargos que ele precisa gerenciar.`) : null,
    kit.sep(),
    nav.voltar([kit.botao({ id: 'permissoes:painel', rotulo: 'Conferir de novo', emoji: 'atualizar' })]),
  ]), { efemero: true });
}

module.exports = {
  nome: 'permissoes',
  painel, diagnostico,
  rotas: {
    painel: { perm: 'admin', run: async (ctx) => ctx.atualizar(await painel(ctx)) },
  },
};
