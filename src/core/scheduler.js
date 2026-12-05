// Agendador único (horário de Brasília). Um "tique" por minuto; cada tarefa decide se roda.
// Tarefas rodam com trava no banco: se houver 2 instâncias do bot, só uma executa.
const { partes } = require('./time');
const { comTrava } = require('./db');
const { log } = require('./log');

const L = log('agenda');
const tarefas = [];
const rodando = new Set();
const ultimas = new Map(); // nome -> { quando, ms, erro } (para o painel do dev)
let timer = null;
let contador = 0;

// t = { nome, cada?: minutos, quando?: (p) => bool, run: (client, p) => Promise }
function agendar(t) { tarefas.push(t); }

async function tique(client) {
  contador++;
  const p = partes();
  for (const t of tarefas) {
    const vez = t.quando ? t.quando(p) : contador % (t.cada || 1) === 0;
    if (!vez || rodando.has(t.nome)) continue;
    rodando.add(t.nome);
    const inicio = Date.now();
    let erro = null;
    comTrava(`kf:${t.nome}`, () => t.run(client, p))
      .catch(e => { erro = String(e?.message || e).slice(0, 200); L.error(`tarefa ${t.nome} falhou`, e?.stack || e); })
      .finally(() => {
        rodando.delete(t.nome);
        const ms = Date.now() - inicio;
        ultimas.set(t.nome, { quando: new Date(inicio), ms, erro });
        if (ms > 20_000) L.warn(`tarefa ${t.nome} levou ${Math.round(ms / 1000)} s`);
      });
  }
}

function iniciar(client) {
  if (timer) return;
  const ate = 60_000 - (Date.now() % 60_000) + 500; // alinha no começo do minuto
  setTimeout(() => { tique(client); timer = setInterval(() => tique(client), 60_000); }, ate);
  L.info(`${tarefas.length} tarefas agendadas`);
}

// Percorre servidores em lotes pequenos (não estoura rate limit nem memória)
async function emLotes(itens, fn, { lote = 5, pausa = 250 } = {}) {
  for (let i = 0; i < itens.length; i += lote) {
    await Promise.all(itens.slice(i, i + lote).map(x => fn(x).catch(e => L.warn('item falhou', e?.message || e))));
    if (i + lote < itens.length) await new Promise(r => setTimeout(r, pausa));
  }
}

module.exports = { agendar, iniciar, tique, emLotes, tarefas, ultimas };
