-- Arquiteto: rascunho por servidor (sobrevive a reinício) e obras com registro do "antes" para desfazer.

CREATE TABLE IF NOT EXISTS arquiteto_rascunhos (
  guild_id VARCHAR(32) PRIMARY KEY,
  user_id VARCHAR(32),
  dados JSONB NOT NULL,
  atualizado_em TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS arquiteto_obras (
  id SERIAL PRIMARY KEY,
  guild_id VARCHAR(32) NOT NULL,
  user_id VARCHAR(32) NOT NULL,
  status VARCHAR(12) NOT NULL DEFAULT 'fila', -- fila | rodando | pausada | concluida | cancelada | falhou | desfazendo | desfeita
  modo VARCHAR(12) NOT NULL,
  planta JSONB NOT NULL,
  acoes JSONB NOT NULL,
  passo INT NOT NULL DEFAULT 0,
  ids JSONB NOT NULL DEFAULT '{}',      -- chave da planta -> id no Discord
  criados JSONB NOT NULL DEFAULT '[]',  -- [{ tipo: 'canal'|'cargo', id }] só o que a obra criou (o desfazer apaga só isso)
  antes JSONB NOT NULL DEFAULT '[]',    -- [{ tipo, id, dados }] como estava cada coisa que a obra mudou
  avisos JSONB NOT NULL DEFAULT '[]',
  cfg_antes JSONB,                      -- configuração do bot antes de ligar
  erro TEXT,
  criado_em TIMESTAMP NOT NULL DEFAULT NOW(),
  iniciado_em TIMESTAMP,
  fim_em TIMESTAMP
);
CREATE INDEX IF NOT EXISTS arquiteto_obras_guild ON arquiteto_obras (guild_id, criado_em DESC);
CREATE INDEX IF NOT EXISTS arquiteto_obras_ativas ON arquiteto_obras (status) WHERE status IN ('fila', 'rodando', 'desfazendo');
