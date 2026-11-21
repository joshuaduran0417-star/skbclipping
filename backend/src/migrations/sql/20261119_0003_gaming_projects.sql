-- Gaming module projects: one row per uploaded video or LIVE segment that
-- will be turned into 9:16 clips with the facecam on top (plan 021).
CREATE TABLE IF NOT EXISTS gaming_projects (
    id VARCHAR(36) PRIMARY KEY,
    user_id VARCHAR(36) NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    task_id VARCHAR(36) REFERENCES tasks(id) ON DELETE CASCADE,
    live_session_id VARCHAR(32) REFERENCES live_stream_sessions(id) ON DELETE CASCADE,
    status VARCHAR(20) NOT NULL DEFAULT 'pending'
        CHECK (status IN ('pending', 'detecting', 'detected', 'needs_manual', 'error')),
    config JSONB NOT NULL DEFAULT '{}'::jsonb,
    detection JSONB NOT NULL DEFAULT '{}'::jsonb,
    game_title VARCHAR(120),
    game_confidence INTEGER CHECK (game_confidence BETWEEN 0 AND 100),
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CHECK (num_nonnulls(task_id, live_session_id) = 1)
);

CREATE INDEX IF NOT EXISTS ix_gaming_projects_user_created
    ON gaming_projects (user_id, created_at DESC);
