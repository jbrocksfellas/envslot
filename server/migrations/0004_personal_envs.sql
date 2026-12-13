-- A personal environment belongs to one user: only they (and server admins) can see it.
ALTER TABLE environments ADD COLUMN owner_id INTEGER REFERENCES users(id);
CREATE UNIQUE INDEX environments_owner ON environments(project_id, owner_id) WHERE owner_id IS NOT NULL;
