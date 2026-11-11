CREATE TABLE IF NOT EXISTS live_stream_sessions (
    id VARCHAR(32) PRIMARY KEY,
    user_id VARCHAR(36) NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    source_url TEXT NOT NULL,
    source_type VARCHAR(20) NOT NULL CHECK (source_type IN ('youtube', 'twitch', 'kick')),
    source_title VARCHAR(200),
    status VARCHAR(20) NOT NULL DEFAULT 'queued'
        CHECK (status IN ('queued', 'recording', 'stopping', 'completed', 'error', 'cancelled')),
    interval_seconds INTEGER NOT NULL CHECK (interval_seconds BETWEEN 60 AND 1800),
    clips_per_interval INTEGER NOT NULL CHECK (clips_per_interval BETWEEN 1 AND 5),
    clip_length VARCHAR(20) NOT NULL DEFAULT 'auto',
    stop_requested BOOLEAN NOT NULL DEFAULT false,
    captured_seconds INTEGER NOT NULL DEFAULT 0 CHECK (captured_seconds >= 0),
    error_message TEXT,
    worker_job_id VARCHAR(100),
    started_at TIMESTAMP WITH TIME ZONE,
    ended_at TIMESTAMP WITH TIME ZONE,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_live_stream_sessions_one_active_per_user
    ON live_stream_sessions (user_id)
    WHERE status IN ('queued', 'recording', 'stopping');
CREATE INDEX IF NOT EXISTS ix_live_stream_sessions_user_created
    ON live_stream_sessions (user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS live_stream_segments (
    id VARCHAR(32) PRIMARY KEY,
    session_id VARCHAR(32) NOT NULL REFERENCES live_stream_sessions(id) ON DELETE CASCADE,
    segment_index INTEGER NOT NULL CHECK (segment_index >= 0),
    duration_seconds INTEGER NOT NULL CHECK (duration_seconds > 0),
    task_id VARCHAR(36) REFERENCES tasks(id) ON DELETE SET NULL,
    status VARCHAR(20) NOT NULL DEFAULT 'queued'
        CHECK (status IN ('queued', 'processing', 'completed', 'error')),
    error_message TEXT,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (session_id, segment_index)
);

CREATE INDEX IF NOT EXISTS ix_live_stream_segments_session
    ON live_stream_segments (session_id, segment_index);
