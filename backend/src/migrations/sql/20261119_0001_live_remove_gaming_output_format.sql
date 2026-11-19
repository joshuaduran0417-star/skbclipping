UPDATE live_stream_sessions SET output_format = 'vertical' WHERE output_format = 'gaming';
ALTER TABLE live_stream_sessions DROP CONSTRAINT IF EXISTS live_stream_sessions_output_format_check;
ALTER TABLE live_stream_sessions ADD CONSTRAINT live_stream_sessions_output_format_check CHECK (output_format IN ('vertical', 'vertical_fit', 'vertical_pan', 'vertical_split', 'original'));
