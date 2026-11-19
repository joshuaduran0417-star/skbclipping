ALTER TABLE live_stream_sessions
    ADD COLUMN IF NOT EXISTS subtitle_language VARCHAR(12) NOT NULL DEFAULT 'auto';
