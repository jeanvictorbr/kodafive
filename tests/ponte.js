// Teste da Ponte com o site: Postgres em memória (PGlite) + Discord simulado.
// Sempre: confere permissão, validação e gravação das operações.
// Com PONTE_E2E_SITE (ex.: http://localhost:4321), PONTE_SECRET e SESSION_SECRET: liga de verdade no site
// rodando localmente e faz o caminho completo (página da Mesa → gravar → banco).
process.env.LOG_LEVEL = process.env.LOG_LEVEL || 'warn';
const SITE = process.env.PONTE_E2E_SITE || '';
if (SITE) process.env.PONTE_URL = SITE.replace(/^http/, 'ws') + '/ponte/ws';

const assert = require('assert');
const crypto = require('crypto');
const db = require('../src/core/db');

const GID = '111111111111111111', ADMIN = '222222222222222222', COMUM = '333333333333333333';
const canal = (id, nome, pode = true) => ({ id, name: nome, type: 0, rawPosition: Number(id.slice(-1)), parent: { name: 'Geral', rawPosition: 0 },
  permissionsFor: () => ({ has: () => pode }) });
const guild = {
  id: GID, name: 'Facção Teste', memberCount: 42, ownerId: '999999999999999999', iconURL: () => null,
  channels: { cache: new Map([['400000000000000001', canal('400000000000000001', 'fichas')], ['400000000000000002', canal('400000000000000002', 'logs')], ['400000000000000003', canal('400000000000000003', 'trancado', false)]]) },
  roles: { cache: new Map([[GID, { id: GID, name: '@everyone', managed: false, position: 0 }], ['500000000000000001', { id: '500000000000000001', name: 'Recrutador', managed: false, position: 5 }], ['500000000000000002', { id: '500000000000000002', name: 'Bot X', managed: true, position: 6 }]]) },
  members: { me: {}, fetch: async ({ user }) => {
    if (user === ADMIN) return { permissions: { has: () => true } };
    if (user === COMUM) return { permissions: { has: () => false } };
    throw new Error('Unknown Member');
  } },
};
const client = { guilds: { cache: new Map([[GID, guild]]) }, ws: { ping: 30 } };

let passos = 0;
const ok = (msg) => { passos++; console.log('✔ ' + msg); };
const recusa = async (p, codigo) => { try { await p; } catch (e) { assert.strictEqual(e.codigo, codigo, `esperava ${codigo}, veio ${e.codigo}: ${e.message}`); return e; } assert.fail(`esperava recusa ${codigo}`); };

(async () => {
  const { PGlite } = await import('@electric-sql/pglite');
  const pg = new PGlite();
  db.usarDriver({
    query: async (sql, params = []) => {
      if (!params.length) { const r = await pg.exec(sql); const u = r[r.length - 1] || { rows: [] }; return { rows: u.rows, rowCount: u.affectedRows ?? u.rows.length }; }
      const r = await pg.query(sql, params);
      return { rows: r.rows, rowCount: r.affectedRows ?? r.rows.length };
    },
  });
  await db.migrar();
  const ponte = require('../src/core/ponte');
  const cfgRepo = require('../src/repo/config');
  const { OPS } = ponte;

  // --- servidores ---
  const lista = await OPS.servidores(client, { usuario: ADMIN, guilds: [GID, '123456789012345678'] });
  assert.deepStrictEqual(lista.map((s) => s.id), [GID]);
  ok('servidores: só lista onde o bot está');

  // --- config ---
  const c = await OPS.config(client, { guild: GID, usuario: ADMIN });
  assert.ok(c.secoes.length >= 5 && c.canais.length === 3 && c.cargos.length === 1, 'canais/cargos filtrados');
  assert.strictEqual(c.premium.ativo, false);
  ok('config: seções, canais e cargos (sem @everyone e sem cargo de bot)');
  await recusa(OPS.config(client, { guild: GID, usuario: COMUM }), 'sem_permissao');
  await recusa(OPS.config(client, { guild: GID, usuario: '444444444444444444' }), 'sem_permissao');
  await recusa(OPS.config(client, { guild: '123456789012345678', usuario: ADMIN }), 'nao_encontrado');
  ok('config: recusa quem não é admin e servidor sem o bot');

  // --- salvar ---
  const r = await OPS.salvar(client, { guild: GID, usuario: ADMIN, patch: { nome_faccao: '  Os Crias  ', canal_rh_id: '400000000000000001', cargo_recrutador_id: '500000000000000001', ponto_max_horas: '8', farm_exigir_print: false } });
  assert.deepStrictEqual(r.valores, { nome_faccao: 'Os Crias', canal_rh_id: '400000000000000001', cargo_recrutador_id: '500000000000000001', ponto_max_horas: '8', farm_exigir_print: false });
  cfgRepo.invalidar(GID);
  const cfg = await cfgRepo.obter(GID);
  assert.strictEqual(cfg.nome_faccao, 'Os Crias'); assert.strictEqual(cfg.ponto_max_horas, 8); assert.strictEqual(cfg.farm_exigir_print, false);
  ok('salvar: grava no banco, limpa espaços e converte tipos');
  await OPS.salvar(client, { guild: GID, usuario: ADMIN, patch: { canal_rh_id: null } });
  assert.strictEqual((await cfgRepo.obter(GID)).canal_rh_id, null);
  ok('salvar: "nenhum" limpa o campo');

  await recusa(OPS.salvar(client, { guild: GID, usuario: COMUM, patch: { nome_faccao: 'x' } }), 'sem_permissao');
  await recusa(OPS.salvar(client, { guild: GID, usuario: ADMIN, patch: { is_vip: true } }), 'invalido');
  await recusa(OPS.salvar(client, { guild: GID, usuario: ADMIN, patch: { ponto_msg_id: '1' } }), 'invalido');
  await recusa(OPS.salvar(client, { guild: GID, usuario: ADMIN, patch: { canal_rh_id: '400000000000000099' } }), 'invalido');
  await recusa(OPS.salvar(client, { guild: GID, usuario: ADMIN, patch: { canal_rh_id: '400000000000000003' } }), 'invalido');
  await recusa(OPS.salvar(client, { guild: GID, usuario: ADMIN, patch: { cargo_aprovado_id: '500000000000000002' } }), 'invalido');
  await recusa(OPS.salvar(client, { guild: GID, usuario: ADMIN, patch: { ponto_max_horas: '7' } }), 'invalido');
  await recusa(OPS.salvar(client, { guild: GID, usuario: ADMIN, patch: { nome_faccao: 'x'.repeat(101) } }), 'invalido');
  await recusa(OPS.salvar(client, { guild: GID, usuario: ADMIN, patch: { farm_exigir_print: 'sim' } }), 'invalido');
  assert.strictEqual((await cfgRepo.obter(GID)).is_vip, false);
  ok('salvar: recusa campo proibido (is_vip, ids de painel), canal sem acesso, cargo de bot e valores fora da regra');

  // --- premium ---
  await recusa(OPS.salvar(client, { guild: GID, usuario: ADMIN, patch: { faq_ativo: false } }), 'invalido');
  ok('salvar: seção Premium bloqueada sem Premium');
  await db.query("INSERT INTO vip_keys (key, dias_validade) VALUES ('KODA-TESTE-0001', 30)");
  await recusa(OPS.premium(client, { guild: GID, usuario: COMUM, chave: 'KODA-TESTE-0001' }), 'sem_permissao');
  const p = await OPS.premium(client, { guild: GID, usuario: ADMIN, chave: 'koda-teste-0001' });
  assert.strictEqual(p.dias, 30);
  await recusa(OPS.premium(client, { guild: GID, usuario: ADMIN, chave: 'KODA-TESTE-0001' }), 'invalido');
  await recusa(OPS.salvar(client, { guild: GID, usuario: ADMIN, patch: { boletim_ativo: true } }), 'invalido');
  await OPS.salvar(client, { guild: GID, usuario: ADMIN, patch: { boletim_ativo: true, boletim_canal_id: '400000000000000002' } });
  assert.strictEqual((await cfgRepo.obter(GID)).boletim_ativo, true);
  ok('premium: chave ativa uma vez só e libera o boletim (que exige canal)');

  // --- ponta a ponta com o site local ---
  if (SITE) {
    assert.ok(process.env.PONTE_SECRET && process.env.SESSION_SECRET, 'defina PONTE_SECRET e SESSION_SECRET iguais aos do .dev.vars');
    ponte.iniciar(client);
    for (let i = 0; i < 50; i++) {
      const s = await (await fetch(SITE + '/')).text();
      if (/KODAFIVE — ONLINE/.test(s)) break;
      await new Promise((r) => setTimeout(r, 300));
      if (i === 49) assert.fail('o site não viu o bot online');
    }
    ok('e2e: bot conectou na ponte e o site mostra ONLINE');

    const b64 = (b) => Buffer.from(b).toString('base64url');
    const corpo = b64(JSON.stringify({ id: ADMIN, nome: 'Admin Teste', avatar: null, exp: Date.now() + 3600_000 }));
    const sig = crypto.createHmac('sha256', process.env.SESSION_SECRET).update(corpo).digest('base64url');
    const cookie = `koda_sessao=${corpo}.${sig}`;

    const pag = await fetch(`${SITE}/painel/${GID}`, { headers: { cookie } });
    const html = await pag.text();
    assert.strictEqual(pag.status, 200); assert.match(html, /Facção Teste/); assert.match(html, /Os Crias/); assert.match(html, /# fichas/);
    ok('e2e: a Mesa carrega a configuração real pelo bot');

    const post = await fetch(`${SITE}/api/servidor/${GID}`, { method: 'POST', headers: { cookie, 'content-type': 'application/json', origin: SITE }, body: JSON.stringify({ patch: { nome_faccao: 'Gravado pelo Site' } }) });
    const j = await post.json();
    assert.ok(j.ok, JSON.stringify(j));
    assert.strictEqual((await cfgRepo.obter(GID)).nome_faccao, 'Gravado pelo Site');
    ok('e2e: gravar no site muda o banco na hora');

    const neg = await fetch(`${SITE}/api/servidor/${GID}`, { method: 'POST', headers: { cookie: cookie.replace(/.$/, 'x'), 'content-type': 'application/json', origin: SITE }, body: JSON.stringify({ patch: { nome_faccao: 'hack' } }) });
    assert.strictEqual(neg.status, 401);
    const outro = (await fetch(`${SITE}/painel/${GID}`, { redirect: 'manual' })).status;
    assert.strictEqual(outro, 302);
    ok('e2e: sessão adulterada e visitante sem login são barrados');
    ponte.parar();
  }

  console.log(`\n${passos} verificações da ponte • nenhum problema`);
  process.exit(0);
})().catch((e) => { console.error('✘', e?.stack || e); process.exit(1); });
