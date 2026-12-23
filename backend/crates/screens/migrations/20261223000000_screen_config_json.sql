-- Spec 392: a config may hold U+0000, which JSONB cannot store; `json` keeps the text.
ALTER TABLE screens ALTER COLUMN config TYPE json USING config::json;
ALTER TABLE boards ALTER COLUMN applied_config TYPE json USING applied_config::json;
ALTER TABLE boards ALTER COLUMN applied_resolved TYPE json USING applied_resolved::json;
