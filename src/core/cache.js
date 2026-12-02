// Cache em memória com validade (TTL) e limite de tamanho — memória nunca cresce sem controle.
class TTLCache {
  constructor({ ttl = 60_000, max = 5000 } = {}) {
    this.ttl = ttl; this.max = max; this.mapa = new Map();
  }
  get(chave) {
    const item = this.mapa.get(chave);
    if (!item) return undefined;
    if (item.expira < Date.now()) { this.mapa.delete(chave); return undefined; }
    return item.valor;
  }
  set(chave, valor, ttl = this.ttl) {
    if (this.mapa.size >= this.max) this.mapa.delete(this.mapa.keys().next().value);
    this.mapa.set(chave, { valor, expira: Date.now() + ttl });
    return valor;
  }
  delete(chave) { this.mapa.delete(chave); }
  has(chave) { return this.get(chave) !== undefined; }
  limpar() {
    const agora = Date.now();
    for (const [k, v] of this.mapa) if (v.expira < agora) this.mapa.delete(k);
  }
  // Busca no cache ou carrega (evita duas consultas iguais ao mesmo tempo).
  async obter(chave, carregar, ttl) {
    const atual = this.get(chave);
    if (atual !== undefined) return atual;
    const p = Promise.resolve().then(carregar).then(v => { this.set(chave, v, ttl); return v; })
      .catch(e => { this.delete(chave); throw e; });
    this.set(chave, p, ttl);
    return p;
  }
}

const caches = new Set();
function criarCache(opts) { const c = new TTLCache(opts); caches.add(c); return c; }
// Faxina periódica de todos os caches
setInterval(() => caches.forEach(c => c.limpar()), 120_000).unref();

module.exports = { TTLCache, criarCache };
