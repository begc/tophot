CREATE TABLE data_retention_identities (
  identity_key text PRIMARY KEY,
  article_id text NOT NULL,
  retired_at timestamptz NOT NULL DEFAULT now()
);
