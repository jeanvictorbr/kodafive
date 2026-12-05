// Pedreiro: executa a obra no Discord, um passo por vez, salvando tudo para continuar depois de um reinício
// e para desfazer. Independente do bot: o que é de cada bot vem no `adaptador`:
//   { salvar(obra, campos), carregar(id), ativas(), sinal(id) -> 'pausar'|'cancelar'|null,
//     ligar(guild, planta, ids) -> cfgAntes, desligar(guild, cfgAntes), publicar(guild, painel, canalId) -> msg|null,
//     boasVindas(guild, canalId, planta, ids) -> msg|null, aoProgresso(obra), aoFim(obra), log }
const { PermissionFlagsBits: P, ChannelType, OverwriteType } = require('discord.js');

const FILA = { simultaneas: 2, pausa: 350 };
const espera = (ms) => new Promise(r => setTimeout(r, ms));
const MOTIVO = 'KodaFive • Arquiteto';
// discord.js 14.2x: a cor do cargo mora em `colors` (`color` está obsoleto e só gera aviso)
const corDe = (r) => r?.colors?.primaryColor ?? r?.color ?? 0;

// ---------------------------------------------------------------- permissões de cada canal
// As permissões que o bot põe nos canais. Só usa o que o próprio bot tem (o Discord recusa dar o que você não tem).
function permissoes(guild, item, ids, bot) {
  const tem = (b) => bot.has(b);
  const VER = P.ViewChannel, FALAR = P.SendMessages;
  const so = (bits) => bits.filter(tem).reduce((a, b) => a | b, 0n);
  const voz = item.tipo === 'voz';
  const escrever = !voz && item.escreve !== 'ninguem';
  const o = [];
  const role = (id, allow, deny = []) => id && o.push({ id, type: OverwriteType.Role, allow: so(allow), deny: so(deny) });
  const membro = ids['cargo:membro'], lider = ids['cargo:lideranca'], recrutador = ids['cargo:recrutador'];

  if (item.ve === 'todos') role(guild.id, voz ? [VER] : escrever ? [VER, FALAR] : [VER], escrever || voz ? [] : [FALAR]);
  else role(guild.id, [], [VER]);
  if (item.ve === 'membros') role(membro, voz ? [VER] : escrever ? [VER, FALAR] : [VER], escrever || voz ? [] : [FALAR]);
  if (item.ve !== 'todos' || !escrever) role(lider, voz ? [VER] : [VER, FALAR]);
  if (item.recrutador) role(recrutador, [VER, FALAR]);
  // o próprio bot sempre vê e publica onde é dele publicar
  o.push({ id: guild.members.me.id, type: OverwriteType.Member,
    allow: so(voz ? [VER] : [VER, FALAR, P.EmbedLinks, P.AttachFiles, P.ReadMessageHistory]), deny: 0n });
  return o.filter(x => x.allow || x.deny);
}

const TIPO_DISCORD = (tipo, comunidade) => (tipo === 'voz' ? ChannelType.GuildVoice : tipo === 'anuncio' && comunidade ? ChannelType.GuildAnnouncement : ChannelType.GuildText);
const ow = (lista) => (lista || []).map(o => ({ id: o.id, type: o.tipo ?? o.type, allow: BigInt(o.allow || 0), deny: BigInt(o.deny || 0) }));
const owJson = (lista) => lista.map(o => ({ id: o.id, tipo: o.type, allow: String(o.allow), deny: String(o.deny) }));
const fotoOw = (ch) => owJson([...(ch.permissionOverwrites?.cache?.values() ?? [])].map(o => ({ id: o.id, type: o.type, allow: o.allow.bitfield, deny: o.deny.bitfield })));

// erros que não adianta repetir: viram aviso e a obra segue
const PERDOAVEL = new Set([10003, 10011, 50013, 50001, 50035, 30013, 30005]);
function explicar(e) {
  const c = e?.code;
  if (c === 50013 || c === 50001) return 'o bot não tem permissão para isso';
  if (c === 10003 || c === 10011) return 'o item foi apagado por alguém durante a obra';
  if (c === 30013 || c === 30005) return 'o servidor chegou no limite do Discord';
  if (c === 50035) return 'o Discord recusou o nome ou o formato';
  return e?.message || 'erro desconhecido';
}

async function tentar(fn, vezes = 3) {
  let ultimo;
  for (let i = 0; i < vezes; i++) {
    try { return await fn(); } catch (e) {
      ultimo = e;
      if (PERDOAVEL.has(e?.code) || (e?.status && e.status < 500 && e.status !== 429)) throw e;
      await espera(1000 * (i + 1));
    }
  }
  throw ultimo;
}

// ---------------------------------------------------------------- cada passo
async function passo(guild, obra, a, ad) {
  const { planta } = obra;
  const ids = obra.ids;
  const bot = guild.members.me.permissions;
  const comunidade = guild.features?.includes?.('COMMUNITY');
  const cargo = (ch) => planta.cargos.find(r => r.chave === ch);
  const catDe = (ch) => planta.categorias.find(c => c.chave === ch);
  const canalDe = (ch) => planta.categorias.flatMap(c => c.canais).find(c => c.chave === ch);
  const ch = (id) => guild.channels.cache.get(id) || guild.channels.fetch(id).catch(() => null);

  switch (a.t) {
    case 'cargo.criar': {
      const c = cargo(a.chave);
      const r = await tentar(() => guild.roles.create({ name: c.nome, colors: { primaryColor: c.cor || 0 }, hoist: !!c.separado, mentionable: false, permissions: 0n, reason: MOTIVO }));
      ids[`cargo:${a.chave}`] = r.id; obra.criados.push({ tipo: 'cargo', id: r.id });
      return;
    }
    case 'cargo.usar': ids[`cargo:${a.chave}`] = a.id; return;
    case 'cargo.editar': {
      const c = cargo(a.chave);
      const r = guild.roles.cache.get(a.id);
      if (!r) { obra.avisos.push(`O cargo ${c.base} sumiu durante a obra; não foi alterado.`); return; }
      ids[`cargo:${a.chave}`] = r.id;
      if (!r.editable) { obra.avisos.push(`O cargo ${r.name} está acima do bot; ficou como estava.`); return; }
      obra.antes.push({ tipo: 'cargo', id: r.id, dados: { nome: r.name, cor: corDe(r), separado: r.hoist } });
      await tentar(() => r.edit({ name: c.nome, colors: { primaryColor: c.cor || corDe(r) }, hoist: !!c.separado, reason: MOTIVO }));
      return;
    }
    case 'cargos.ordenar': {
      if (!bot.has(P.ManageRoles)) { obra.avisos.push('A ordem dos cargos ficou como estava: o bot não tem a permissão Gerenciar cargos.'); return; }
      // posições atuais (o cache pode estar defasado depois de criar vários cargos)
      await guild.roles.fetch?.().catch(() => null);
      const lista = [...new Set(planta.cargos.map(c => guild.roles.cache.get(ids[`cargo:${c.chave}`])).filter(r => r && r.editable && r.id !== guild.id))];
      if (!lista.length) return;
      // Só troca de lugar entre os cargos que o bot pode mexer, reaproveitando as posições que eles já ocupam.
      // Assim nenhum cargo acima do bot nem de integração (outros bots, impulso) muda de posição:
      // mandar "logo abaixo do bot" empurrava esses cargos e o Discord recusava tudo com 50013.
      const editaveis = [...guild.roles.cache.values()]
        .filter(r => r.id !== guild.id && r.editable)
        .sort((a, b) => b.position - a.position);
      const daObra = new Set(lista.map(r => r.id));
      const ordem = [...lista, ...editaveis.filter(r => !daObra.has(r.id))];
      const vagas = editaveis.map(r => r.position);
      const mudar = ordem.map((r, i) => ({ role: r.id, position: vagas[i] })).filter(({ role, position }) => guild.roles.cache.get(role).position !== position);
      if (!mudar.length) return;
      obra.antes.push({ tipo: 'ordemCargos', dados: ordem.map(r => ({ id: r.id, posicao: r.position })) });
      try {
        await tentar(() => guild.roles.setPositions(mudar));
      } catch (e) {
        if (e?.code !== 50013) throw e;
        obra.avisos.push(`A ordem dos cargos ficou como estava: o Discord recusou. Em Configurações do servidor › Cargos, arraste o cargo ${guild.members.me.roles.highest.name} para o topo da lista e rode a obra de novo.`);
      }
      return;
    }
    case 'cat.criar': {
      const c = catDe(a.chave);
      const nova = await tentar(() => guild.channels.create({ name: c.nome, type: ChannelType.GuildCategory, permissionOverwrites: permissoes(guild, c, ids, bot), reason: MOTIVO }));
      ids[`cat:${a.chave}`] = nova.id; obra.criados.push({ tipo: 'canal', id: nova.id });
      return;
    }
    case 'cat.usar': ids[`cat:${a.chave}`] = a.id; return;
    case 'cat.editar': {
      const c = catDe(a.chave);
      const atual = await ch(a.id);
      if (!atual) { // apagaram no meio: cria de novo
        const nova = await tentar(() => guild.channels.create({ name: c.nome, type: ChannelType.GuildCategory, permissionOverwrites: permissoes(guild, c, ids, bot), reason: MOTIVO }));
        ids[`cat:${a.chave}`] = nova.id; obra.criados.push({ tipo: 'canal', id: nova.id });
        return;
      }
      ids[`cat:${a.chave}`] = atual.id;
      obra.antes.push({ tipo: 'canal', id: atual.id, dados: { nome: atual.name, overwrites: fotoOw(atual) } });
      await tentar(() => atual.edit({ name: c.nome, permissionOverwrites: permissoes(guild, c, ids, bot), reason: MOTIVO }));
      return;
    }
    case 'canal.criar': {
      const c = canalDe(a.chave);
      const pai = ids[`cat:${a.cat}`] || null;
      const novo = await tentar(() => guild.channels.create({
        name: c.nome, type: TIPO_DISCORD(c.tipo, comunidade), parent: pai,
        ...(c.topico && c.tipo !== 'voz' ? { topic: c.topico } : {}),
        permissionOverwrites: permissoes(guild, c, ids, bot), reason: MOTIVO,
      }));
      ids[a.chave] = novo.id; obra.criados.push({ tipo: 'canal', id: novo.id });
      return;
    }
    case 'canal.usar': ids[a.chave] = a.id; return;
    case 'canal.editar': {
      const c = canalDe(a.chave);
      const atual = await ch(a.id);
      if (!atual) { // apagaram no meio: cria
        const novo = await tentar(() => guild.channels.create({ name: c.nome, type: TIPO_DISCORD(c.tipo, comunidade), parent: ids[`cat:${a.cat}`] || null, permissionOverwrites: permissoes(guild, c, ids, bot), reason: MOTIVO }));
        ids[a.chave] = novo.id; obra.criados.push({ tipo: 'canal', id: novo.id });
        return;
      }
      ids[a.chave] = atual.id;
      obra.antes.push({ tipo: 'canal', id: atual.id, dados: { nome: atual.name, pai: atual.parentId, topico: atual.topic ?? null, overwrites: fotoOw(atual), sincronizado: atual.permissionsLocked ?? null } });
      await tentar(() => atual.edit({
        name: c.nome, parent: ids[`cat:${a.cat}`] || null, lockPermissions: false,
        permissionOverwrites: permissoes(guild, c, ids, bot),
        ...(c.topico && !atual.topic && c.tipo !== 'voz' ? { topic: c.topico } : {}), reason: MOTIVO,
      }));
      return;
    }
    case 'arquivo.criar': {
      const nova = await tentar(() => guild.channels.create({
        name: a.n > 1 ? `🗄️ ARQUIVO ${a.n}` : '🗄️ ARQUIVO', type: ChannelType.GuildCategory, reason: MOTIVO,
        permissionOverwrites: [{ id: guild.id, type: OverwriteType.Role, deny: P.ViewChannel }, { id: guild.members.me.id, type: OverwriteType.Member, allow: P.ViewChannel }],
      }));
      ids[`arquivo:${a.n}`] = nova.id; obra.criados.push({ tipo: 'canal', id: nova.id, arquivo: true });
      return;
    }
    case 'canal.arquivar': {
      const atual = await ch(a.id);
      if (!atual) return;
      obra.antes.push({ tipo: 'canal', id: atual.id, dados: { nome: atual.name, pai: atual.parentId, overwrites: fotoOw(atual), sincronizado: atual.permissionsLocked ?? null } });
      await tentar(() => atual.edit({ parent: ids[`arquivo:${a.lote}`], lockPermissions: true, reason: MOTIVO }));
      return;
    }
    case 'cat.apagarVazia': {
      const atual = await ch(a.id);
      if (!atual) return;
      if (guild.channels.cache.some(x => x.parentId === atual.id)) return; // ainda tem canal: não apaga
      obra.antes.push({ tipo: 'catApagada', id: atual.id, dados: { nome: atual.name, posicao: atual.rawPosition ?? atual.position, overwrites: fotoOw(atual) } });
      await tentar(() => atual.delete(MOTIVO));
      return;
    }
    case 'canais.ordenar': {
      const pos = [];
      planta.categorias.forEach((c, i) => { const id = ids[`cat:${c.chave}`]; if (id) pos.push({ channel: id, position: i }); });
      for (const c of planta.categorias) c.canais.forEach((x, i) => { if (ids[x.chave]) pos.push({ channel: ids[x.chave], position: i }); });
      if (pos.length) await tentar(() => guild.channels.setPositions(pos));
      return;
    }
    case 'ligar': {
      obra.cfgAntes = await ad.ligar(guild, planta, ids);
      return;
    }
    case 'publicar': {
      const canalId = ids[a.chave];
      if (!canalId) return;
      const m = await ad.publicar(guild, a.painel, canalId).catch(e => { ad.log?.warn?.(`publicar ${a.painel}`, e?.message); return null; });
      if (m === false) return; // o bot pulou de propósito (ex.: módulo Premium sem plano)
      if (!m) obra.avisos.push(`Não consegui publicar o painel de ${a.painel} em <#${canalId}>; publique pelo módulo.`);
      else obra.criados.push({ tipo: 'msg', canal: m.channelId, id: m.id });
      return;
    }
    case 'boasvindas': {
      const canalId = ids[a.chave];
      const m = canalId && await ad.boasVindas(guild, canalId, planta, ids).catch(() => null);
      if (m) obra.criados.push({ tipo: 'msg', canal: m.channelId, id: m.id });
      return;
    }
    default:
  }
}

// ---------------------------------------------------------------- execução
const emAndamento = new Set();
const fila = [];
let adaptadorAtual = null;
let clienteAtual = null;

function configurar(client, adaptador) { clienteAtual = client; adaptadorAtual = adaptador; }

// põe a obra na fila e devolve a posição (0 = já começa)
function agendar(id) {
  if (emAndamento.has(id) || fila.includes(id)) return posicao(id);
  fila.push(id);
  bombear();
  return posicao(id);
}
const posicao = (id) => (emAndamento.has(id) ? 0 : fila.indexOf(id) + 1);

function bombear() {
  while (emAndamento.size < FILA.simultaneas && fila.length) {
    const id = fila.shift();
    emAndamento.add(id);
    rodar(id).catch(e => adaptadorAtual?.log?.error?.(`obra ${id}`, e?.stack || e)).finally(() => { emAndamento.delete(id); bombear(); });
  }
}

async function rodar(id) {
  const ad = adaptadorAtual;
  const obra = await ad.carregar(id);
  if (!obra || !['fila', 'rodando', 'desfazendo'].includes(obra.status)) return;
  const guild = clienteAtual.guilds.cache.get(obra.guild_id);
  if (!guild || !guild.members.me) return ad.salvar(obra, { status: 'falhou', erro: 'O bot não está mais no servidor.', fim_em: new Date() });
  if (obra.status === 'desfazendo') return desfazer(guild, obra, ad);

  await ad.salvar(obra, { status: 'rodando', iniciado_em: obra.iniciado_em || new Date() });
  let ultimoAviso = 0;
  while (obra.passo < obra.acoes.length) {
    const s = ad.sinal(obra.id);
    if (s === 'pausar') { await ad.salvar(obra, { status: 'pausada' }); ad.aoProgresso?.(obra); return; }
    if (s === 'cancelar') { obra.status = 'desfazendo'; await ad.salvar(obra, { status: 'desfazendo' }); return desfazer(guild, obra, ad); }
    const a = obra.acoes[obra.passo];
    try { await passo(guild, obra, a, ad); } catch (e) {
      obra.avisos.push(`Passo "${a.t}" pulado: ${explicar(e)}.`);
      ad.log?.warn?.(`obra ${obra.id} passo ${a.t}`, e?.code || e?.message);
    }
    obra.passo++;
    await ad.salvar(obra, { passo: obra.passo, ids: obra.ids, criados: obra.criados, antes: obra.antes, avisos: obra.avisos, cfg_antes: obra.cfgAntes ?? obra.cfg_antes ?? null });
    if (Date.now() - ultimoAviso > 2500) { ultimoAviso = Date.now(); ad.aoProgresso?.(obra); }
    await espera(FILA.pausa);
  }
  obra.status = 'concluida';
  await ad.salvar(obra, { status: 'concluida', fim_em: new Date() });
  ad.aoFim?.(obra);
}

// Desfazer: apaga só o que a obra criou e devolve o "antes" do que ela mudou (de trás para frente)
async function desfazer(guild, obra, ad) {
  const avisos = [];
  const tenta = async (fn, oque) => { try { await tentar(fn, 2); } catch (e) { avisos.push(`${oque}: ${explicar(e)}`); } await espera(FILA.pausa); };
  // 1) mensagens publicadas em canais que já existiam
  for (const c of obra.criados.filter(x => x.tipo === 'msg')) {
    const canal = guild.channels.cache.get(c.canal);
    if (canal && !obra.criados.some(x => x.tipo === 'canal' && x.id === c.canal)) await tenta(async () => { const m = await canal.messages.fetch(c.id).catch(() => null); if (m) await m.delete(); }, 'mensagem');
  }
  // 2) categorias apagadas voltam (e guardamos o id novo para os canais voltarem para dentro)
  const novoId = new Map();
  for (const a of obra.antes.filter(x => x.tipo === 'catApagada')) {
    await tenta(async () => {
      const c = await guild.channels.create({ name: a.dados.nome, type: ChannelType.GuildCategory, permissionOverwrites: ow(a.dados.overwrites), reason: `${MOTIVO} (desfazer)` });
      novoId.set(a.id, c.id);
    }, `categoria ${a.dados.nome}`);
  }
  // 3) canais e cargos mudados voltam como eram (de trás para frente)
  for (const a of [...obra.antes].reverse()) {
    if (a.tipo === 'canal') {
      const ch = guild.channels.cache.get(a.id);
      if (!ch) continue;
      const pai = a.dados.pai ? (novoId.get(a.dados.pai) || a.dados.pai) : undefined;
      await tenta(() => ch.edit({
        name: a.dados.nome, ...(a.dados.overwrites ? { permissionOverwrites: ow(a.dados.overwrites) } : {}),
        ...('pai' in a.dados ? { parent: pai && guild.channels.cache.has(pai) ? pai : null, lockPermissions: false } : {}),
        ...('topico' in a.dados && ch.type !== ChannelType.GuildVoice ? { topic: a.dados.topico } : {}), reason: `${MOTIVO} (desfazer)`,
      }), `canal ${a.dados.nome}`);
    } else if (a.tipo === 'cargo') {
      const r = guild.roles.cache.get(a.id);
      if (r?.editable) await tenta(() => r.edit({ name: a.dados.nome, colors: { primaryColor: a.dados.cor ?? 0 }, hoist: a.dados.separado, reason: `${MOTIVO} (desfazer)` }), `cargo ${a.dados.nome}`);
    }
  }
  // 4) apaga o que a obra criou: canais (primeiro os de dentro), depois categorias, depois cargos
  const criadosCanais = obra.criados.filter(x => x.tipo === 'canal').map(x => guild.channels.cache.get(x.id)).filter(Boolean);
  for (const ch of criadosCanais.filter(c => c.type !== ChannelType.GuildCategory)) await tenta(() => ch.delete(`${MOTIVO} (desfazer)`), `canal ${ch.name}`);
  for (const ch of criadosCanais.filter(c => c.type === ChannelType.GuildCategory)) {
    if (guild.channels.cache.some(x => x.parentId === ch.id)) { avisos.push(`A categoria ${ch.name} ficou porque tem canais que não são da obra.`); continue; }
    await tenta(() => ch.delete(`${MOTIVO} (desfazer)`), `categoria ${ch.name}`);
  }
  for (const c of obra.criados.filter(x => x.tipo === 'cargo')) {
    const r = guild.roles.cache.get(c.id);
    if (r?.editable) await tenta(() => r.delete(`${MOTIVO} (desfazer)`), `cargo ${r.name}`);
  }
  // 5) configuração do bot volta
  if (obra.cfg_antes || obra.cfgAntes) await ad.desligar(guild, obra.cfg_antes || obra.cfgAntes).catch(() => {});
  obra.status = 'desfeita';
  obra.avisos = [...obra.avisos, ...avisos];
  await ad.salvar(obra, { status: 'desfeita', avisos: obra.avisos, fim_em: new Date() });
  ad.aoFim?.(obra);
}

// retoma o que ficou no meio (reinício do bot)
async function retomar() {
  const ad = adaptadorAtual;
  if (!ad) return;
  for (const o of await ad.ativas()) agendar(o.id);
}

module.exports = { configurar, agendar, posicao, retomar, permissoes, passo, desfazer, FILA, emAndamento };
