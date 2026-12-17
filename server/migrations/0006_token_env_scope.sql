-- Machine tokens for every project: env_scope is "@me" (the creator's personal environments) or a shared environment slug.
ALTER TABLE tokens ADD COLUMN env_scope TEXT;
