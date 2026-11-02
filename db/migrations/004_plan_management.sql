ALTER TABLE plans ADD COLUMN seed_key text UNIQUE;
UPDATE plans SET seed_key=lower(name) WHERE name IN ('Free','Pro','Team');

ALTER TABLE plan_versions ADD COLUMN display_name text NOT NULL DEFAULT '';
ALTER TABLE plan_versions ADD COLUMN description text NOT NULL DEFAULT '';
ALTER TABLE plan_versions ADD COLUMN revision integer NOT NULL DEFAULT 1;
ALTER TABLE plan_versions ADD COLUMN published_at timestamptz;
UPDATE plan_versions v SET display_name=p.name,description=p.description,
  published_at=CASE WHEN v.status='published' THEN now() END FROM plans p WHERE p.id=v.plan_id;
ALTER TABLE plan_versions ADD CHECK (btrim(display_name) <> '');
CREATE UNIQUE INDEX one_draft_per_plan ON plan_versions(plan_id) WHERE status='draft';
ALTER TABLE features ADD COLUMN is_builtin boolean NOT NULL DEFAULT false;
ALTER TABLE features ADD COLUMN revision integer NOT NULL DEFAULT 1;
UPDATE features SET is_builtin=true WHERE key IN ('view_reports','expanded_summary','export_csv');

CREATE FUNCTION protect_published_version() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status='published' THEN
    RAISE EXCEPTION 'Published versions are immutable. Create a new draft.' USING ERRCODE='23514';
  END IF;
  IF TG_OP='UPDATE' THEN
    IF NEW.status='published' THEN NEW.published_at=now(); END IF;
    RETURN NEW;
  END IF;
  RETURN OLD;
END;
$$;
CREATE TRIGGER immutable_published_version BEFORE UPDATE OR DELETE ON plan_versions
FOR EACH ROW EXECUTE FUNCTION protect_published_version();

CREATE FUNCTION protect_published_entitlement() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE version_status text;
BEGIN
  IF TG_OP <> 'INSERT' THEN
    SELECT status INTO version_status FROM plan_versions WHERE id=OLD.plan_version_id FOR UPDATE;
    IF version_status='published' THEN
      RAISE EXCEPTION 'Published entitlements are immutable.' USING ERRCODE='23514';
    END IF;
  END IF;
  IF TG_OP <> 'DELETE' THEN
    SELECT status INTO version_status FROM plan_versions WHERE id=NEW.plan_version_id FOR UPDATE;
    IF version_status='published' THEN
      RAISE EXCEPTION 'Published entitlements are immutable.' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
  END IF;
  RETURN OLD;
END;
$$;
CREATE TRIGGER immutable_published_entitlement BEFORE INSERT OR UPDATE OR DELETE ON plan_entitlements
FOR EACH ROW EXECUTE FUNCTION protect_published_entitlement();

CREATE FUNCTION protect_feature_key() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.key IS DISTINCT FROM OLD.key AND
    (OLD.is_builtin OR EXISTS(SELECT 1 FROM plan_entitlements WHERE feature_id=OLD.id)) THEN
    RAISE EXCEPTION 'Referenced and built-in feature keys are fixed.' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER stable_feature_key BEFORE UPDATE ON features FOR EACH ROW EXECUTE FUNCTION protect_feature_key();
