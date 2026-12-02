-- Rede KodaFive: facções que optam por participar compartilham quem foi expulso por traição.
-- A facção que registrou fica guardada só para auditoria e NUNCA é mostrada às outras.

CREATE TABLE IF NOT EXISTS rede_membros (
  guild_id VARCHAR(32) PRIMARY KEY,
  ativo BOOLEAN NOT NULL DEFAULT false,
  bloqueado BOOLEAN NOT NULL DEFAULT false,
  bloqueado_motivo TEXT,
  canal_alerta_id VARCHAR(32),
  entrou_em TIMESTAMP,
  entrou_por VARCHAR(32),
  saiu_em TIMESTAMP,
  alertas INT NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS rede_registros (
  id SERIAL PRIMARY KEY,
  user_id VARCHAR(32) NOT NULL,
  guild_id VARCHAR(32) NOT NULL,
  categoria VARCHAR(16) NOT NULL,
  resumo VARCHAR(140),
  registrado_por VARCHAR(32) NOT NULL,
  conduta_id INT,
  status VARCHAR(12) NOT NULL DEFAULT 'ativo',   -- ativo | contestado | removido | expirado
  criado_em TIMESTAMP NOT NULL DEFAULT NOW(),
  expira_em TIMESTAMP NOT NULL DEFAULT (NOW() + INTERVAL '90 days'),
  removido_por VARCHAR(32),
  removido_em TIMESTAMP,
  motivo_remocao TEXT
);
CREATE INDEX IF NOT EXISTS ix_rede_reg_user ON rede_registros (user_id) WHERE status IN ('ativo', 'contestado');
CREATE INDEX IF NOT EXISTS ix_rede_reg_guild ON rede_registros (guild_id, criado_em DESC);
-- uma facção só tem um registro vigente por pessoa
CREATE UNIQUE INDEX IF NOT EXISTS ux_rede_reg_vigente ON rede_registros (user_id, guild_id) WHERE status IN ('ativo', 'contestado');

CREATE TABLE IF NOT EXISTS rede_contestacoes (
  id SERIAL PRIMARY KEY,
  registro_id INT NOT NULL REFERENCES rede_registros (id) ON DELETE CASCADE,
  user_id VARCHAR(32) NOT NULL,
  texto TEXT NOT NULL,
  status VARCHAR(12) NOT NULL DEFAULT 'pendente', -- pendente | aceita | negada
  criado_em TIMESTAMP NOT NULL DEFAULT NOW(),
  decidido_por VARCHAR(32),
  decidido_em TIMESTAMP
);
CREATE INDEX IF NOT EXISTS ix_rede_cont_status ON rede_contestacoes (status, criado_em);
CREATE UNIQUE INDEX IF NOT EXISTS ux_rede_cont_registro ON rede_contestacoes (registro_id);
