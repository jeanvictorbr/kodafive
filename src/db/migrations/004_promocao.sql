-- Promoção automática: regras por cargo, sugestões diárias e aprovação em 1 clique. Nunca promove sozinho.

CREATE TABLE IF NOT EXISTS promo_config (
  guild_id VARCHAR(32) PRIMARY KEY,
  ativo BOOLEAN NOT NULL DEFAULT false,
  canal_id VARCHAR(32),            -- onde a liderança recebe as sugestões
  cargo_aprovador_id VARCHAR(32),  -- quem pode aprovar (além da administração)
  canal_anuncio_id VARCHAR(32),    -- anúncio público da promoção (opcional)
  remover_anterior BOOLEAN NOT NULL DEFAULT true
);

CREATE TABLE IF NOT EXISTS promo_regras (
  id SERIAL PRIMARY KEY,
  guild_id VARCHAR(32) NOT NULL,
  cargo_de_id VARCHAR(32) NOT NULL,
  cargo_para_id VARCHAR(32) NOT NULL,
  horas_min INT NOT NULL DEFAULT 0,    -- horas de ponto nos últimos 30 dias
  farm_min INT NOT NULL DEFAULT 0,     -- itens validados nos últimos 30 dias
  nivel_min INT NOT NULL DEFAULT 0,    -- nível de XP
  dias_min INT NOT NULL DEFAULT 0,     -- dias no servidor
  conduta VARCHAR(12) NOT NULL DEFAULT 'limpa', -- limpa | sem_susp | ignorar
  criado_em TIMESTAMP NOT NULL DEFAULT NOW(),
  UNIQUE (guild_id, cargo_de_id)
);

CREATE TABLE IF NOT EXISTS promo_sugestoes (
  id SERIAL PRIMARY KEY,
  guild_id VARCHAR(32) NOT NULL,
  user_id VARCHAR(32) NOT NULL,
  regra_id INT REFERENCES promo_regras (id) ON DELETE SET NULL,
  cargo_de_id VARCHAR(32) NOT NULL,
  cargo_para_id VARCHAR(32) NOT NULL,
  status VARCHAR(12) NOT NULL DEFAULT 'pendente', -- pendente | promovido | adiado | recusado | expirado
  metricas JSONB,
  motivo TEXT,
  criado_em TIMESTAMP NOT NULL DEFAULT NOW(),
  decidido_por VARCHAR(32),
  decidido_em TIMESTAMP,
  adiado_ate TIMESTAMP,
  canal_id VARCHAR(32),
  mensagem_id VARCHAR(32)
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_promo_pendente ON promo_sugestoes (guild_id, user_id) WHERE status = 'pendente';
CREATE INDEX IF NOT EXISTS ix_promo_guild_user ON promo_sugestoes (guild_id, user_id, criado_em DESC);
