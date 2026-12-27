// Respostas recusadas pelo Discord: erro 50027 (Invalid Webhook Token).
// O token de cada clique vale 15 minutos, mas às vezes o Discord aceita o "pensando…" e recusa a resposta
// logo depois (discord-api-docs#6851). Aqui: nova tentativa, registro do tempo desde o clique, memória do que
// já foi feito (para o segundo clique não repetir a ação) e um aviso resumido no lugar de um alerta por erro.
const { log, webhook } = require('./log');
const { criarCache } = require('./cache');

const L = log('recusas');
const CODIGO = 50027;
const VALIDADE = 14.5 * 60_000;       // perto dos 15 min o token venceu mesmo: não adianta insistir
const ESPERAS = [500, 1500, 3000];    // pausas entre as tentativas (ms)
const RESUMO_A_CADA = 5 * 60_000;

const ehRecusa = (e) => e?.code === CODIGO;
const idade = (i) => Math.max(0, Date.now() - (i.createdTimestamp || Date.now()));
const rota = (i) => String(i.customId || i.commandName || '?').slice(0, 60);
const seg = (ms) => `${(ms / 1000).toFixed(1).replace('.', ',')} s`;

// ---------------- registro e resumo ----------------
const totais = { resolvidas: 0, editadas: 0, perdidas: 0 };
let lote = [];
let timer = null;

// resultado: 'resolvidas' (nova tentativa deu certo) | 'editadas' (mensagem editada pelo bot) | 'perdidas' (a pessoa ficou sem confirmação)
function registrar(i, resultado) {
  const ms = idade(i);
  totais[resultado]++;
  lote.push({ rota: rota(i), gid: i.guildId, ms, resultado });
  L.warn(`resposta recusada pelo Discord (${CODIGO}, ${resultado}) ${seg(ms)} depois do clique: ${rota(i)} no servidor ${i.guildId}`);
  if (!timer) { timer = setTimeout(enviarResumo, RESUMO_A_CADA); timer.unref?.(); }
}

function resumo(itens) {
  const n = (r) => itens.filter(x => x.resultado === r).length;
  const tempos = itens.map(x => x.ms).sort((a, b) => a - b);
  const vencidas = tempos.filter(t => t > VALIDADE).length;
  const porRota = new Map();
  for (const x of itens) {
    const chave = x.rota.split(':').slice(0, 2).join(':');
    const r = porRota.get(chave) || { n: 0, gids: new Set() };
    r.n++; r.gids.add(x.gid); porRota.set(chave, r);
  }
  const linhas = [...porRota].sort((a, b) => b[1].n - a[1].n).slice(0, 8)
    .map(([r, v]) => `• \`${r}\` ×${v.n} • servidor ${[...v.gids].slice(0, 3).join(', ')}${v.gids.size > 3 ? ` e mais ${v.gids.size - 3}` : ''}`);
  return {
    title: `${itens.length} ${itens.length === 1 ? 'resposta recusada' : 'respostas recusadas'} pelo Discord`,
    description: [
      `Nova tentativa resolveu: **${n('resolvidas')}** • Editadas direto: **${n('editadas')}** • Sem confirmação: **${n('perdidas')}**`,
      `Tempo desde o clique: ${seg(tempos[0])} a ${seg(tempos[tempos.length - 1])}${vencidas ? ` • ${vencidas} passaram do prazo de 15 min` : ''}`,
      ...linhas,
    ].join('\n'),
    color: 0xF59E0B,
  };
}

function enviarResumo() {
  clearTimeout(timer); timer = null;
  const itens = lote; lote = [];
  if (itens.length) webhook(resumo(itens));
  return itens.length;
}

// ---------------- nova tentativa ----------------
// Recusa (401) quer dizer que nada foi enviado: repetir não duplica a mensagem.
async function insistir(ctx, fn) {
  for (let n = 0; ; n++) {
    try {
      const r = await fn();
      if (n) registrar(ctx.i, 'resolvidas');
      return r;
    } catch (e) {
      if (!ehRecusa(e)) throw e;
      if (ctx._recusado || n >= ESPERAS.length || idade(ctx.i) > VALIDADE) { ctx._recusado = true; throw e; }
      await new Promise(r => setTimeout(r, ESPERAS[n]));
    }
  }
}

// ---------------- ações que não podem repetir ----------------
const emCurso = new Set();
const semConfirmacao = criarCache({ ttl: 10 * 60_000, max: 2000 }); // chave -> o que já foi feito

// Guarda o que a rota declarou com ctx.feito() quando a confirmação não chegou à pessoa
function lembrar(ctx) { if (ctx?._chave && ctx._feito) semConfirmacao.set(ctx._chave, ctx._feito); }

async function umaVez(ctx, chave, fazer) {
  const antes = semConfirmacao.get(chave);
  if (antes) {
    await ctx.ok(`${antes}\n-# O Discord não deixou mostrar esta confirmação antes, então a ação não foi repetida. Para fazer mais uma vez, envie de novo.`, { titulo: 'Já estava feito' });
    semConfirmacao.delete(chave); // só esquece depois que a pessoa viu
    return;
  }
  if (emCurso.has(chave)) return ctx.info('Seu pedido anterior ainda está sendo processado. Aguarde alguns segundos.');
  emCurso.add(chave);
  ctx._chave = chave;
  try { return await fazer(); } finally { emCurso.delete(chave); }
}

module.exports = { ehRecusa, registrar, resumo, enviarResumo, insistir, lembrar, umaVez, totais, ESPERAS };
