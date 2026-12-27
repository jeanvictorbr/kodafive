// Roteador único: todo botão, menu, formulário e comando passa por aqui.
// customId no formato "modulo:acao:arg1:arg2" (máx. 100 caracteres).
const fs = require('fs');
const path = require('path');
const { Ctx } = require('./ctx');
const perms = require('./perms');
const kit = require('../ui/kit');
const { log, webhook } = require('./log');
const uso = require('./uso');
const recusas = require('./recusas');

const L = log('rotas');
const rotas = new Map();      // 'modulo:acao' -> handler
const legado = [];            // [regex, (match) => 'modulo:acao:args']
const comandos = new Map();   // nome -> comando
const modulos = [];

function carregar() {
  if (modulos.length) return modulos;
  const dir = path.join(__dirname, '..', 'modules');
  for (const arq of fs.readdirSync(dir).filter(f => f.endsWith('.js')).sort()) {
    const mod = require(path.join(dir, arq));
    modulos.push(mod);
    for (const [acao, h] of Object.entries(mod.rotas || {})) {
      const chave = `${mod.nome}:${acao}`;
      if (rotas.has(chave)) throw new Error(`rota duplicada: ${chave}`);
      rotas.set(chave, { perm: 'admin', ...h, chave, modulo: mod.nome });
    }
    for (const l of mod.legado || []) legado.push(l);
    for (const c of mod.comandos || []) comandos.set(c.dados.name, { perm: 'publico', ...c, modulo: mod.nome });
  }
  L.info(`${modulos.length} módulos, ${rotas.size} rotas, ${comandos.size} comandos`);
  return modulos;
}

function resolver(customId) {
  let id = customId;
  for (const [re, destino] of legado) {
    const m = id.match(re);
    if (m) { id = typeof destino === 'function' ? destino(m) : destino; break; }
  }
  const partes = id.split(':');
  const h = rotas.get(`${partes[0]}:${partes[1]}`);
  return h ? { h, args: partes.slice(2) } : null;
}

// Painel de "função Premium"
async function ofertaPremium(ctx) {
  const premium = require('../modules/vip');
  return ctx.responder(premium.oferta());
}

async function executar(ctx, h, args, extra) {
  const cfg = await ctx.cfg();
  if (!perms.pode(h.perm, { membro: ctx.membro, guild: ctx.guild, uid: ctx.uid, cfg })) {
    return ctx.erro(`Esta ação é exclusiva para ${perms.NOMES[h.perm] || 'a equipe autorizada'}.`, { titulo: 'Acesso restrito' });
  }
  if (h.vip && !(await ctx.premium())) return ofertaPremium(ctx);
  uso.contar(ctx.gid, h.modulo);
  // rotas pesadas (imagem, várias consultas): adia já, antes do trabalho que pode travar o processo
  if (h.adiar && !h.abreModal) await ctx.adiar(typeof h.adiar === 'string' ? h.adiar : undefined);
  // ação que não pode repetir: `unico` devolve o que identifica o pedido (canal, item, quantidade…)
  if (h.unico) return recusas.umaVez(ctx, `${ctx.gid}:${ctx.uid}:${h.chave}:${h.unico(ctx, args)}`, () => h.run(ctx, args, extra));
  return h.run(ctx, args, extra);
}

async function tratar(i) {
  let ctx;
  const inicio = Date.now();
  try {
    // Fora de servidor (DM): só as rotas marcadas com `dm: true` (ex.: contestar registro da Rede)
    if (!i.guildId) {
      const r = (i.isMessageComponent?.() || i.isModalSubmit?.()) ? resolver(i.customId) : null;
      if (!r?.h.dm) {
        if (i.isRepliable()) await i.reply({ ...kit.aviso('info', 'O KodaFive funciona dentro dos servidores. Use os comandos lá.') }).catch(() => {});
        return;
      }
      ctx = new Ctx(i, { abreModal: !!r.h.abreModal, modo: 'reply' });
      return await r.h.run(ctx, r.args);
    }
    if (i.isAutocomplete()) {
      const c = comandos.get(i.commandName);
      return c?.autocompletar ? c.autocompletar(i) : i.respond([]);
    }
    if (i.isChatInputCommand() || i.isContextMenuCommand()) {
      const c = comandos.get(i.commandName);
      if (!c) return;
      ctx = new Ctx(i, { modo: 'reply', abreModal: !!c.abreModal });
      await executar(ctx, c, [], undefined);
    } else if (i.isMessageComponent() || i.isModalSubmit()) {
      const r = resolver(i.customId);
      if (!r) {
        ctx = new Ctx(i, { modo: 'reply' });
        return ctx.info('Este painel é de uma versão anterior do KodaFive. Peça para a administração publicar o painel de novo.', { titulo: 'Painel desatualizado' });
      }
      ctx = new Ctx(i, { abreModal: !!r.h.abreModal, modo: r.h.modo || 'auto' });
      await executar(ctx, r.h, r.args);
    }
  } catch (e) {
    // Interação expirada (passou dos 3 s) ou já respondida: não há mais como responder a ela.
    // Não é erro do código da rota; registra como aviso e não tenta mandar outra resposta.
    if (e?.code === 10062 || e?.code === 40060) {
      L.warn(`interação expirou antes da resposta (${Date.now() - inicio} ms, código ${e.code}): ${i.customId || i.commandName}`);
      stats.expiradas++;
      return;
    }
    // O Discord recusou a resposta mesmo com novas tentativas: a ação já rodou e não há como avisar a pessoa por aqui.
    // Fica no console e no resumo do webhook; o próximo clique igual recebe a confirmação que faltou.
    if (recusas.ehRecusa(e)) {
      recusas.registrar(i, 'perdidas');
      recusas.lembrar(ctx);
      return;
    }
    const codigo = Math.random().toString(36).slice(2, 7).toUpperCase();
    L.error(`[${codigo}] ${i.customId || i.commandName}:`, e?.stack || e);
    stats.erros++;
    ultimosErros.unshift({ codigo, rota: String(i.customId || i.commandName || '?').slice(0, 60), msg: String(e?.message || e).slice(0, 140), gid: i.guildId, quando: new Date() });
    ultimosErros.length = Math.min(ultimosErros.length, 15);
    webhook({ title: `Erro ${codigo}`, description: `\`${i.customId || i.commandName}\`\n\`\`\`${String(e?.message || e).slice(0, 900)}\`\`\``, color: 0xEF4444,
      footer: { text: `servidor ${i.guildId}` } });
    if (ctx) await ctx.erro(`Algo deu errado do nosso lado. Já fomos avisados.\n-# Código do erro: \`${codigo}\``).catch(() => {});
  } finally {
    ctx?.fim();
    const ms = Date.now() - inicio;
    stats.interacoes++; stats.msTotal += ms;
    if (ms > 2500) { stats.lentas++; L.warn(`interação lenta (${ms} ms): ${i.customId || i.commandName}`); }
  }
}

// Números desde que o bot ligou (painel do dev)
const stats = { interacoes: 0, lentas: 0, erros: 0, expiradas: 0, msTotal: 0 };
const ultimosErros = [];

module.exports = { carregar, tratar, resolver, rotas, comandos, modulos, executar, stats, ultimosErros };
