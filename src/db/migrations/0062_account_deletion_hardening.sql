-- 0062 — Account deletion, hardened.
--
-- 1. The purge no longer locks every business.
--    0051 switched user triggers off (ALTER TABLE … DISABLE TRIGGER USER) on
--    every table carrying a tenant_id. ALTER TABLE takes a SHARE ROW EXCLUSIVE
--    lock held to commit, so while one closed business was being purged no
--    other business could write a bill. Now the guards themselves let a
--    sanctioned operation through: a SECURITY DEFINER function records the
--    operation in app.privileged_ops for its own transaction, and the guards
--    (forbid_mutation, guard_filed_return_period) consult that record. The
--    runtime role cannot write app.privileged_ops (no grant on schema app
--    tables), and a row only counts for the transaction that wrote it, so
--    setting the app.privileged_op GUC by hand opens nothing.
--
-- 2. The audit trail keeps no more network data than it needs.
--    app.scrub_user_audit   — when a person deletes their sign-in, their IP
--                             addresses and their devices' names leave this
--                             business's audit trail; the rows themselves stay
--                             (they are the business's financial audit trail).
--    app.scrub_audit_ip     — IP addresses older than the retention period
--                             (env AUDIT_IP_RETENTION_DAYS, 180 by default:
--                             the CERT-In log period) are cleared, in batches.
--
-- 3. The proof-of-deletion record is not kept for ever.
--    app.purge_old_deletion_records removes completed requests older than the
--    retention period (env ACCOUNT_DELETION_RECORD_RETENTION_DAYS).
--
-- 4. account_deletions.channel — whether the request came from the app or was
--    taken by support for someone who could not open the app.
--
-- Additive: new table, functions, index and column; three functions replaced
-- with behaviour that is a superset of the old (the old refusals still apply to
-- everything except the sanctioned operations).

SET LOCAL search_path = public, extensions;

-- ===========================================================================
-- 1. Sanctioned privileged operations
-- ===========================================================================

-- Lives in schema app, which the runtime role is granted no table rights on.
-- The column is deliberately not called tenant_id: the purge discovers the
-- tables to empty by that column name, and must not empty this one mid-purge.
CREATE TABLE app.privileged_ops (
  kind          TEXT  NOT NULL CHECK (kind IN ('purge', 'audit_scrub', 'deletion_record_retention')),
  -- The business the operation is limited to; null = every business.
  scope_tenant  UUID,
  xact          xid8  NOT NULL DEFAULT pg_current_xact_id()
);
CREATE INDEX privileged_ops_xact_idx ON app.privileged_ops (xact);
REVOKE ALL ON app.privileged_ops FROM PUBLIC;

-- True when the current transaction is running operation p_kind over p_tenant.
CREATE FUNCTION app.privileged_op_active(p_kind TEXT, p_tenant UUID) RETURNS BOOLEAN
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog
AS $$
  SELECT EXISTS (
    SELECT 1 FROM app.privileged_ops o
     WHERE o.xact = pg_current_xact_id()
       AND o.kind = p_kind
       AND (o.scope_tenant IS NULL OR o.scope_tenant = p_tenant));
$$;

-- The backstop for append-only tables, unchanged for everyone else.
CREATE OR REPLACE FUNCTION app.forbid_mutation() RETURNS TRIGGER
LANGUAGE plpgsql SET search_path = pg_catalog
AS $$
DECLARE
  v_op     TEXT := current_setting('app.privileged_op', true);
  v_tenant UUID;
BEGIN
  -- The GUC is only a cheap pre-check so ordinary statements never look further;
  -- app.privileged_op_active is what decides.
  IF v_op IS NOT NULL AND v_op <> '' THEN
    v_tenant := (to_jsonb(OLD) ->> 'tenant_id')::uuid;
    IF v_op = 'purge' AND v_tenant IS NOT NULL
       AND app.privileged_op_active('purge', v_tenant) THEN
      RETURN COALESCE(NEW, OLD);
    END IF;
    IF v_op = 'audit_scrub' AND TG_TABLE_NAME = 'audit_log' AND TG_OP = 'UPDATE'
       AND app.privileged_op_active('audit_scrub', v_tenant) THEN
      RETURN NEW;
    END IF;
    IF v_op = 'deletion_record_retention' AND TG_TABLE_NAME = 'account_deletions' AND TG_OP = 'DELETE'
       AND app.privileged_op_active('deletion_record_retention', v_tenant) THEN
      RETURN OLD;
    END IF;
  END IF;
  RAISE EXCEPTION '% does not permit %; write a reversing record instead', TG_TABLE_NAME, TG_OP
    USING ERRCODE = 'restrict_violation';
END $$;

CREATE OR REPLACE FUNCTION app.guard_filed_return_period() RETURNS TRIGGER
LANGUAGE plpgsql SET search_path = pg_catalog
AS $$
BEGIN
  IF OLD.status <> 'filed' THEN
    RETURN COALESCE(NEW, OLD);
  END IF;
  IF current_setting('app.gst_reopen_period', true) = OLD.id::text THEN
    RETURN COALESCE(NEW, OLD);
  END IF;
  IF TG_OP = 'DELETE' THEN
    IF current_setting('app.privileged_op', true) = 'purge'
       AND app.privileged_op_active('purge', OLD.tenant_id) THEN
      RETURN OLD;
    END IF;
    RAISE EXCEPTION 'return period % is filed and cannot be deleted', OLD.id
      USING ERRCODE = 'restrict_violation';
  END IF;
  IF (NEW.status, NEW.workings, NEW.total_taxable, NEW.total_tax, NEW.prepared_at, NEW.prepared_by,
      NEW.filed_at, NEW.filed_by, NEW.arn)
     IS DISTINCT FROM
     (OLD.status, OLD.workings, OLD.total_taxable, OLD.total_tax, OLD.prepared_at, OLD.prepared_by,
      OLD.filed_at, OLD.filed_by, OLD.arn) THEN
    RAISE EXCEPTION 'return period % is filed; its figures, status and ARN cannot change', OLD.id
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END $$;

-- Starts / ends a sanctioned operation for the current transaction.
CREATE FUNCTION app.begin_privileged_op(p_kind TEXT, p_tenant UUID) RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $$
BEGIN
  INSERT INTO app.privileged_ops (kind, scope_tenant) VALUES (p_kind, p_tenant);
  PERFORM set_config('app.privileged_op', p_kind, true);
END $$;

CREATE FUNCTION app.end_privileged_op() RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $$
BEGIN
  DELETE FROM app.privileged_ops WHERE xact = pg_current_xact_id();
  PERFORM set_config('app.privileged_op', '', true);
END $$;

-- The purge of 0051, without switching any trigger off.
CREATE OR REPLACE FUNCTION app.purge_deleted_business(p_tenant UUID)
RETURNS TABLE (rows_deleted BIGINT, users_deleted INTEGER)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public
AS $$
DECLARE
  v_tables    TEXT[];
  v_members   UUID[];
  v_remaining TEXT[];
  v_held      TEXT[];
  v_table     TEXT;
  v_user      UUID;
  v_count     BIGINT;
  v_deleted   BIGINT := 0;
  v_users     INTEGER := 0;
  v_progress  INTEGER;
  v_pass      INTEGER := 0;
  v_left      BIGINT;
BEGIN
  -- The request, locked: a second instance purging at the same moment waits
  -- here, then finds it purged and returns nothing.
  PERFORM 1 FROM account_deletions
   WHERE tenant_id = p_tenant AND scope = 'business' AND purged_at IS NULL
   FOR UPDATE;
  IF NOT FOUND THEN
    RETURN;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM tenants WHERE id = p_tenant AND status = 'cancelled') THEN
    RAISE EXCEPTION 'tenant % asked to be deleted but is not closed', p_tenant
      USING ERRCODE = 'check_violation';
  END IF;

  -- Every table with a tenant_id, found now: one added by a later migration
  -- is purged without anyone remembering to list it here.
  SELECT array_agg(format('%I.%I', c.table_schema, c.table_name)
                   ORDER BY c.table_schema, c.table_name)
    INTO v_tables
    FROM information_schema.columns c
    JOIN information_schema.tables t
      ON t.table_schema = c.table_schema AND t.table_name = c.table_name
     AND t.table_type = 'BASE TABLE'
   WHERE c.column_name = 'tenant_id' AND c.table_schema IN ('public', 'app')
     AND NOT (c.table_schema = 'public' AND c.table_name = 'account_deletions');

  -- Bills, payments and ledgers refuse deletion through their guards. This
  -- transaction, and only for this business, is the sanctioned exception.
  PERFORM app.begin_privileged_op('purge', p_tenant);

  SELECT array_agg(DISTINCT user_id) INTO v_members FROM memberships WHERE tenant_id = p_tenant;

  -- Table by table; a table another one still points at is retried on the
  -- next pass. A pass with no progress is a cycle, and fails the purge.
  v_remaining := v_tables;
  WHILE cardinality(v_remaining) > 0 LOOP
    v_pass := v_pass + 1;
    v_held := ARRAY[]::TEXT[];
    v_progress := 0;
    FOREACH v_table IN ARRAY v_remaining LOOP
      BEGIN
        EXECUTE format('DELETE FROM %s WHERE tenant_id = $1', v_table) USING p_tenant;
        GET DIAGNOSTICS v_count = ROW_COUNT;
        v_deleted := v_deleted + v_count;
        v_progress := v_progress + 1;
      EXCEPTION WHEN foreign_key_violation THEN
        v_held := v_held || v_table;
      END;
    END LOOP;
    IF cardinality(v_held) > 0 AND v_progress = 0 THEN
      RAISE EXCEPTION 'purge of % made no progress on pass %; still referenced: %',
        p_tenant, v_pass, array_to_string(v_held, ', ');
    END IF;
    v_remaining := v_held;
  END LOOP;

  -- Members of no other business go entirely, unless another business's
  -- record still points at them; those stay erased (the request erased them).
  FOREACH v_user IN ARRAY coalesce(v_members, ARRAY[]::UUID[]) LOOP
    CONTINUE WHEN EXISTS (
      SELECT 1 FROM memberships
       WHERE user_id = v_user AND tenant_id <> p_tenant AND deleted_at IS NULL);
    BEGIN
      DELETE FROM users WHERE id = v_user;
      GET DIAGNOSTICS v_count = ROW_COUNT;
      v_users := v_users + v_count::INTEGER;
    EXCEPTION WHEN foreign_key_violation THEN
      NULL;
    END;
  END LOOP;

  DELETE FROM tenants WHERE id = p_tenant;
  UPDATE account_deletions SET purged_at = now()
   WHERE tenant_id = p_tenant AND scope = 'business';

  PERFORM app.end_privileged_op();

  -- Nothing of the business may be left behind.
  FOREACH v_table IN ARRAY v_tables LOOP
    EXECUTE format('SELECT count(*) FROM %s WHERE tenant_id = $1', v_table)
      INTO v_left USING p_tenant;
    IF v_left > 0 THEN
      RAISE EXCEPTION 'purge of % left % rows in %', p_tenant, v_left, v_table;
    END IF;
  END LOOP;

  rows_deleted := v_deleted;
  users_deleted := v_users;
  RETURN NEXT;
END $$;

-- ===========================================================================
-- 2. Audit trail minimisation
-- ===========================================================================

-- What the age-based scrub reads.
CREATE INDEX audit_log_ip_age_idx ON audit_log (occurred_at) WHERE ip IS NOT NULL;

-- A person leaving the current business: their IP addresses, and the names
-- they gave their devices, leave its audit trail. Returns rows changed.
CREATE FUNCTION app.scrub_user_audit(p_user UUID) RETURNS INTEGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public
AS $$
DECLARE
  v_tenant UUID := app.current_tenant_id();
  v_count  INTEGER := 0;
  v_n      INTEGER;
BEGIN
  IF v_tenant IS NULL THEN
    RAISE EXCEPTION 'scrub_user_audit needs a tenant context' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM app.begin_privileged_op('audit_scrub', v_tenant);

  UPDATE audit_log SET ip = NULL
   WHERE tenant_id = v_tenant AND user_id = p_user AND ip IS NOT NULL;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_count := v_count + v_n;

  UPDATE audit_log a SET changes = a.changes - 'label'
   WHERE a.tenant_id = v_tenant AND a.entity_type = 'device'
     AND a.changes ? 'label'
     AND a.entity_id IN (SELECT d.id FROM devices d WHERE d.tenant_id = v_tenant AND d.user_id = p_user);
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_count := v_count + v_n;

  PERFORM app.end_privileged_op();
  RETURN v_count;
END $$;

-- Clears IP addresses older than p_older_than, at most p_batch rows a call;
-- the caller repeats until it returns fewer than p_batch.
CREATE FUNCTION app.scrub_audit_ip(p_older_than INTERVAL, p_batch INTEGER) RETURNS INTEGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public
AS $$
DECLARE
  v_n INTEGER;
BEGIN
  IF p_older_than < INTERVAL '1 day' THEN
    RAISE EXCEPTION 'scrub_audit_ip refuses a period under a day' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  PERFORM app.begin_privileged_op('audit_scrub', NULL);
  UPDATE audit_log SET ip = NULL
   WHERE id IN (SELECT id FROM audit_log
                 WHERE ip IS NOT NULL AND occurred_at < now() - p_older_than
                 ORDER BY occurred_at LIMIT p_batch);
  GET DIAGNOSTICS v_n = ROW_COUNT;
  PERFORM app.end_privileged_op();
  RETURN v_n;
END $$;

-- ===========================================================================
-- 3. Retention of the proof-of-deletion record
-- ===========================================================================

-- Removes completed requests whose completion is older than p_older_than.
-- Returns rows removed. Unfinished requests are never touched.
CREATE FUNCTION app.purge_old_deletion_records(p_older_than INTERVAL) RETURNS INTEGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public
AS $$
DECLARE
  v_n INTEGER;
BEGIN
  IF p_older_than < INTERVAL '365 days' THEN
    RAISE EXCEPTION 'deletion records are kept at least a year' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  PERFORM app.begin_privileged_op('deletion_record_retention', NULL);
  DELETE FROM account_deletions
   WHERE purged_at IS NOT NULL AND purged_at < now() - p_older_than;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  PERFORM app.end_privileged_op();
  RETURN v_n;
END $$;

-- ===========================================================================
-- 4. Where the request came from
-- ===========================================================================

ALTER TABLE account_deletions
  ADD COLUMN channel TEXT NOT NULL DEFAULT 'app' CHECK (channel IN ('app', 'support'));

-- ===========================================================================
-- 5. Runtime grants: starting privileged work is for the definer functions
--    above, never for the API directly. Done inside grant_runtime_privileges,
--    which every later migration calls and which grants every app function,
--    so no later migration can hand them back by accident.
-- ===========================================================================

CREATE OR REPLACE FUNCTION app.grant_runtime_privileges() RETURNS VOID
LANGUAGE plpgsql
AS $$
DECLARE
  r RECORD;
BEGIN
  GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO app_runtime;
  GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO app_runtime;
  REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA app FROM PUBLIC;
  GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA app TO app_runtime;
  -- Schema-maintenance helpers are for migrations only.
  REVOKE EXECUTE ON FUNCTION app.setup_tenant_table(TEXT), app.restrict_table(TEXT, TEXT[]),
    app.grant_runtime_privileges() FROM app_runtime;
  -- Opening a privileged operation is for SECURITY DEFINER functions only.
  REVOKE EXECUTE ON FUNCTION app.begin_privileged_op(TEXT, UUID), app.end_privileged_op()
    FROM app_runtime;

  FOR r IN SELECT table_name, forbidden FROM app.restricted_tables LOOP
    EXECUTE format('REVOKE %s ON public.%I FROM app_runtime', array_to_string(r.forbidden, ', '), r.table_name);
  END LOOP;
END $$;

SELECT app.grant_runtime_privileges();
