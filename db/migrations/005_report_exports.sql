-- Successful exports keep their original CSV so retries never regenerate/count it.
-- Nullable snapshot fields preserve any pre-existing usage records during upgrades.
ALTER TABLE usage_events ADD COLUMN csv_data text;
ALTER TABLE usage_events ADD COLUMN file_name text;
ALTER TABLE usage_events ADD COLUMN report_title text;
ALTER TABLE usage_events ADD COLUMN actor_user_id integer REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE usage_events ADD COLUMN plan_version_id integer REFERENCES plan_versions(id);
CREATE INDEX usage_events_organization_date ON usage_events(organization_id,created_at DESC,id DESC);
