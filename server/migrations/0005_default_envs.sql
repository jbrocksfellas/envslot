-- Every project starts with development and production; existing projects get them once on the next start.
ALTER TABLE projects ADD COLUMN default_envs_pending INTEGER NOT NULL DEFAULT 0;
UPDATE projects SET default_envs_pending = 1;
