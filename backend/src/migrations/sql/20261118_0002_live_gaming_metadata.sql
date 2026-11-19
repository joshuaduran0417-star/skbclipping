ALTER TABLE live_stream_sessions
    ADD COLUMN IF NOT EXISTS game_title VARCHAR(120);
