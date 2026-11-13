CREATE TABLE "user_presence" (
    "session_id" VARCHAR(36) NOT NULL,
    "user_id" VARCHAR(36) NOT NULL,
    "active_since" TIMESTAMPTZ NOT NULL,
    "last_seen_at" TIMESTAMPTZ NOT NULL,
    CONSTRAINT "user_presence_pkey" PRIMARY KEY ("session_id"),
    CONSTRAINT "user_presence_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "user_presence_session_id_fkey" FOREIGN KEY ("session_id") REFERENCES "session"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "ix_user_presence_user" ON "user_presence"("user_id");
CREATE INDEX "ix_user_presence_last_seen" ON "user_presence"("last_seen_at");
