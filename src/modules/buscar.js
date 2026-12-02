// Busca de mensagens (Tribunal): "o que essa pessoa disse?", usando a busca nativa do Discord (mar/2026).
// Precisa de "Ver histórico de mensagens" no servidor e do intent de conteúdo ligado no bot.
const { SlashCommandBuilder, ContextMenuCommandBuilder, ApplicationCommandType, InteractionContextType } = require('discord.js');
const kit = require('../ui/kit');
const { ts } = require('../core/time');
const { log } = require('../core/log');

const L = log('buscar');
const LIMITE = 10;
const esperar = (ms) => new Promise(r => setTimeout(r, ms));

// Chama a busca; se o servidor ainda não foi indexado (resposta 202), espera o tempo pedido e tenta de novo.
async function buscar(client, gid, { texto, autor }) {
  const q = new URLSearchParams({ limit: String(LIMITE), sort_by: 'timestamp', sort_order: 'desc' });
  if (texto) q.set('content', texto.slice(0, 1024));
  if (autor) q.append('author_id', autor);
  for (let tentativa = 0; tentativa < 3; tentativa++) {
    const r = await client.rest.get(`/guilds/${gid}/messages/search`, { query: q });
    if (r?.code === 110000) { await esperar(Math.min(Math.max((r.retry_after || 1) * 1000, 500), 5000)); continue; }
    return { total: r?.total_results ?? 0, mensagens: (r?.messages || []).flat() };
  }
  return null;
}

const limpar = (s) => String(s || '').replace(/\s+/g, ' ').replace(/[`]/g, "'").trim();

async function resultado(ctx, { texto, autor }) {
  await ctx.adiar('reply');
  if (!texto && !autor) return ctx.erro('Informe um texto ou um membro para buscar.');
  let r;
  try { r = await buscar(ctx.client, ctx.gid, { texto, autor }); } catch (e) {
    L.warn(`busca falhou em ${ctx.gid}: ${e.message}`);
    return ctx.erro('A busca do Discord não respondeu. O bot precisa da permissão **Ver histórico de mensagens** e do acesso a conteúdo de mensagens ligado.', { titulo: 'Busca indisponível' });
  }
  if (!r) return ctx.info('O Discord ainda está indexando as mensagens deste servidor. Tente de novo em instantes.');
  const titulo = `## 🔎 Busca de mensagens${autor ? ` • <@${autor}>` : ''}${texto ? ` • “${limpar(texto).slice(0, 60)}”` : ''}`;
  const linhas = r.mensagens.slice(0, LIMITE).map(m => {
    const link = `https://discord.com/channels/${ctx.gid}/${m.channel_id}/${m.id}`;
    return `**<@${m.author?.id}>** em <#${m.channel_id}> ${ts(m.timestamp, 'R')}\n${limpar(m.content).slice(0, 180) || '*(sem texto)*'} [ir](${link})`;
  });
  return ctx.responder(kit.msg(kit.painel('tribunal', [
    kit.texto(titulo),
    kit.sep(),
    kit.texto(linhas.length ? linhas.join('\n\n') : 'Nenhuma mensagem encontrada.'),
    kit.texto(`-# ${r.total} resultado(s) no total • mostrando os ${Math.min(linhas.length, LIMITE)} mais recentes • só a liderança vê isto`),
  ]), { efemero: true }));
}

module.exports = {
  nome: 'buscar',
  buscar,
  comandos: [
    {
      perm: 'tribunal',
      dados: new ContextMenuCommandBuilder().setName('Últimas mensagens').setType(ApplicationCommandType.User).setContexts(InteractionContextType.Guild),
      run: (ctx) => resultado(ctx, { autor: ctx.i.targetUser.id }),
    },
    {
      perm: 'tribunal',
      dados: new SlashCommandBuilder().setName('buscar').setDescription('Busca mensagens do servidor por texto e/ou membro (só liderança).')
        .setContexts(InteractionContextType.Guild)
        .addStringOption(o => o.setName('texto').setDescription('Palavra ou frase a procurar').setMaxLength(200))
        .addUserOption(o => o.setName('membro').setDescription('Só mensagens desta pessoa')),
      run: (ctx) => resultado(ctx, { texto: ctx.i.options?.getString?.('texto') || '', autor: ctx.i.options?.getUser?.('membro')?.id }),
    },
  ],
};
