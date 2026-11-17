CREATE TABLE IF NOT EXISTS "site_maintenance" (
    "key" VARCHAR(64) NOT NULL PRIMARY KEY,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "updated_by" VARCHAR(36) REFERENCES "users"("id") ON DELETE SET NULL,
    "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS "idx_site_maintenance_updated_by"
    ON "site_maintenance"("updated_by");

INSERT INTO "site_maintenance" ("key", "enabled")
VALUES
    ('global', false),
    ('create', false),
    ('live', false),
    ('library', false),
    ('social', false),
    ('analytics', false),
    ('agents', false),
    ('api', false),
    ('settings', false),
    ('editor', false)
ON CONFLICT ("key") DO NOTHING;
