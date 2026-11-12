ALTER TABLE live_stream_sessions
    ADD COLUMN IF NOT EXISTS output_format VARCHAR(20) NOT NULL DEFAULT 'vertical'
        CHECK (output_format IN ('vertical', 'vertical_fit', 'vertical_pan', 'vertical_split', 'original'));
