ALTER TABLE live_stream_sessions
    ADD COLUMN IF NOT EXISTS source_video_id VARCHAR(11);
