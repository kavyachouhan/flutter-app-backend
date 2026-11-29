-- 0058: filed-return snapshots and an audited reopen; item UQC; supplier credit-note numbers for 2B.
--
-- Table contract:
--   gst_return_snapshots   append-only. The filed state of a return period each time it changes:
--                          'filed' when a return is recorded as filed, 'reopened' when a filed
--                          return is reopened (the state being given up), 'gstr1a' when a GSTR-1A
--                          is filed for a period whose GSTR-1 is filed. supersedes_id links each
--                          snapshot to the one before it for the same period (or, for 'gstr1a', to
--                          the GSTR-1's filed snapshot), so the chain shows every filed version.
--   itc_movement_voids     append-only. A movement listed here no longer counts: its GSTR-3B was
--                          reopened. Movements themselves stay append-only (0051); every reader
--                          filters with NOT EXISTS against this table.
--   app.reopen_gst_period(period, user, reason)
--                          The only way a filed return changes status. Refuses when a later return of
--                          the same type and GSTIN is filed, when a GSTR-3B or GSTR-1A of the same
--                          period is filed (for a GSTR-1), when a filed GSTR-9 covers it, or when an
--                          active amendment took its original from this period's GSTR-1. Otherwise:
--                          snapshots the filed state, sets the period back to 'prepared' (workings
--                          kept, filing fields cleared) through the 0050 trigger's
--                          app.gst_reopen_period setting, voids the period's ITC movements, lowers
--                          the registration's lock to the day before the period with a 'reopen'
--                          event carrying the reason, and bumps lock_epoch so devices refresh.
--                          Who may call it (owner, OTP, reason) is enforced by the API.
--   items.uqc              optional official Unit Quantity Code chosen for an item; null = derived
--                          from the unit text (data/gst-rules/base.json).
--   debit_notes.supplier_note_number / supplier_note_date
--                          the number and date of the credit note the supplier issued against our
--                          debit note, so a GSTR-2B credit note (cdnr, typ C) can be matched exactly.
--                          Editable after saving (the API refuses once the credit is in a filed 3B).
--
-- Backfill: one 'filed' snapshot per period already filed, so every filed return has a chain head.
-- No other existing data changes.

SET LOCAL search_path = public, extensions;

-- --- Snapshots ---------------------------------------------------------------

CREATE TABLE gst_return_snapshots (
  id               UUID        PRIMARY KEY,
  tenant_id        UUID        NOT NULL REFERENCES tenants (id),
  return_period_id UUID        NOT NULL,
  kind             TEXT        NOT NULL CHECK (kind IN ('filed', 'reopened', 'gstr1a')),
  gstin            TEXT        NOT NULL,
  return_type      TEXT        NOT NULL,
  period_year      INTEGER     NOT NULL,
  period_month     INTEGER     NOT NULL,
  workings         JSONB,
  total_taxable    BIGINT,
  total_tax        BIGINT,
  arn              TEXT,
  filed_at         TIMESTAMPTZ,
  filed_by         UUID        REFERENCES users (id),
  supersedes_id    UUID,
  reason           TEXT        CHECK (reason IS NULL OR length(reason) BETWEEN 10 AND 500),
  created_by       UUID        REFERENCES users (id),
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  server_seq       BIGINT      NOT NULL DEFAULT 0,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, return_period_id) REFERENCES gst_return_periods (tenant_id, id),
  FOREIGN KEY (tenant_id, supersedes_id) REFERENCES gst_return_snapshots (tenant_id, id),
  CHECK ((kind = 'reopened') = (reason IS NOT NULL))
);
CREATE INDEX gst_return_snapshots_period_idx ON gst_return_snapshots (tenant_id, return_period_id, created_at);
SELECT app.setup_tenant_table('gst_return_snapshots');
SELECT app.restrict_table('gst_return_snapshots', ARRAY['UPDATE', 'DELETE']);

-- Chain head for every return filed before this migration.
INSERT INTO gst_return_snapshots (id, tenant_id, return_period_id, kind, gstin, return_type,
                                  period_year, period_month, workings, total_taxable, total_tax,
                                  arn, filed_at, filed_by, created_by, created_at)
SELECT gen_random_uuid(), p.tenant_id, p.id, 'filed', p.gstin, p.return_type, p.period_year,
       p.period_month, p.workings, p.total_taxable, p.total_tax, p.arn, p.filed_at, p.filed_by,
       p.filed_by, COALESCE(p.filed_at, now())
  FROM gst_return_periods p
 WHERE p.status = 'filed';

-- --- ITC movement voids ----------------------------------------------------------

CREATE TABLE itc_movement_voids (
  id               UUID        PRIMARY KEY,
  tenant_id        UUID        NOT NULL REFERENCES tenants (id),
  movement_id      UUID        NOT NULL,
  snapshot_id      UUID        NOT NULL,
  created_by       UUID        NOT NULL REFERENCES users (id),
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  server_seq       BIGINT      NOT NULL DEFAULT 0,
  UNIQUE (tenant_id, id),
  UNIQUE (movement_id),
  FOREIGN KEY (tenant_id, movement_id) REFERENCES itc_movements (tenant_id, id),
  FOREIGN KEY (tenant_id, snapshot_id) REFERENCES gst_return_snapshots (tenant_id, id)
);
SELECT app.setup_tenant_table('itc_movement_voids');
SELECT app.restrict_table('itc_movement_voids', ARRAY['UPDATE', 'DELETE']);

-- --- Reopen ------------------------------------------------------------------------

CREATE FUNCTION app.reopen_gst_period(
  p_period UUID,
  p_user   UUID,
  p_reason TEXT
) RETURNS UUID
LANGUAGE plpgsql SET search_path = pg_catalog, public
AS $$
DECLARE
  p          gst_return_periods%ROWTYPE;
  head       UUID;
  snap       UUID := gen_random_uuid();
  reg        gst_registrations%ROWTYPE;
  level      TEXT;
  new_through DATE;
  epoch      BIGINT;
BEGIN
  IF p_reason IS NULL OR length(btrim(p_reason)) < 10 THEN
    RAISE EXCEPTION 'a reason of at least 10 characters is required' USING ERRCODE = 'check_violation';
  END IF;

  SELECT * INTO p FROM gst_return_periods WHERE id = p_period FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'return period % not found', p_period USING ERRCODE = 'no_data_found';
  END IF;
  IF p.status <> 'filed' THEN
    RAISE EXCEPTION 'return period % is not filed', p_period USING ERRCODE = 'check_violation';
  END IF;

  -- A later filed return of the same type was built on this one.
  IF EXISTS (SELECT 1 FROM gst_return_periods q
              WHERE q.tenant_id = p.tenant_id AND q.gstin = p.gstin AND q.return_type = p.return_type
                AND q.status = 'filed' AND q.period_from > p.period_to) THEN
    RAISE EXCEPTION 'a later % is filed for %; reopen that one first', p.return_type, p.gstin
      USING ERRCODE = 'restrict_violation', HINT = 'later_return_filed';
  END IF;

  IF p.return_type = 'gstr1' THEN
    -- GSTR-3B and GSTR-1A of the same period are filed against this GSTR-1.
    IF EXISTS (SELECT 1 FROM gst_return_periods q
                WHERE q.tenant_id = p.tenant_id AND q.gstin = p.gstin AND q.status = 'filed'
                  AND q.return_type IN ('gstr3b', 'gstr1a')
                  AND q.period_from <= p.period_to AND q.period_to >= p.period_from) THEN
      RAISE EXCEPTION 'the GSTR-3B or GSTR-1A of this period is filed; reopen it first'
        USING ERRCODE = 'restrict_violation', HINT = 'dependent_return_filed';
    END IF;
    -- Amendments copied their "original" from this filed return.
    IF EXISTS (SELECT 1 FROM gst_amendments a
                WHERE a.tenant_id = p.tenant_id AND a.gstin = p.gstin AND a.status = 'active'
                  AND a.original_period = to_char(p.period_to, 'YYYY-MM')) THEN
      RAISE EXCEPTION 'active amendments were made against this return; withdraw them first'
        USING ERRCODE = 'restrict_violation', HINT = 'amendments_exist';
    END IF;
  END IF;

  -- A filed annual return summed this period.
  IF p.return_type IN ('gstr1', 'gstr3b') AND EXISTS (
       SELECT 1 FROM gst_return_periods q
        WHERE q.tenant_id = p.tenant_id AND q.gstin = p.gstin AND q.return_type = 'gstr9'
          AND q.status = 'filed' AND q.period_from <= p.period_to AND q.period_to >= p.period_from) THEN
    RAISE EXCEPTION 'the GSTR-9 covering this period is filed'
      USING ERRCODE = 'restrict_violation', HINT = 'annual_return_filed';
  END IF;

  SELECT s.id INTO head FROM gst_return_snapshots s
   WHERE s.return_period_id = p.id ORDER BY s.created_at DESC, s.id DESC LIMIT 1;

  INSERT INTO gst_return_snapshots (id, tenant_id, return_period_id, kind, gstin, return_type,
                                    period_year, period_month, workings, total_taxable, total_tax,
                                    arn, filed_at, filed_by, supersedes_id, reason, created_by)
  VALUES (snap, p.tenant_id, p.id, 'reopened', p.gstin, p.return_type, p.period_year, p.period_month,
          p.workings, p.total_taxable, p.total_tax, p.arn, p.filed_at, p.filed_by, head,
          btrim(p_reason), p_user);

  PERFORM set_config('app.gst_reopen_period', p.id::text, true);
  UPDATE gst_return_periods
     SET status = 'prepared', filed_at = NULL, filed_by = NULL, arn = NULL, updated_at = now()
   WHERE id = p.id;
  PERFORM set_config('app.gst_reopen_period', '', true);

  INSERT INTO itc_movement_voids (id, tenant_id, movement_id, snapshot_id, created_by)
  SELECT gen_random_uuid(), m.tenant_id, m.id, snap, p_user
    FROM itc_movements m
   WHERE m.tenant_id = p.tenant_id AND m.return_period_id = p.id
     AND NOT EXISTS (SELECT 1 FROM itc_movement_voids v WHERE v.movement_id = m.id);

  level := CASE p.return_type WHEN 'gstr1' THEN 'gstr1_filed' WHEN 'gstr3b' THEN 'gstr3b_filed' END;
  IF level IS NOT NULL THEN
    SELECT * INTO reg FROM gst_registrations
     WHERE tenant_id = p.tenant_id AND gstin = p.gstin AND deleted_at IS NULL FOR UPDATE;
    IF FOUND THEN
      new_through := p.period_from - 1;
      UPDATE gst_registrations
         SET lock_epoch = lock_epoch + 1,
             -- LEAST ignores NULL, so a registration never locked must stay unlocked.
             gstr1_locked_through = CASE WHEN level = 'gstr1_filed' AND gstr1_locked_through IS NOT NULL
                                         THEN LEAST(gstr1_locked_through, new_through)
                                         ELSE gstr1_locked_through END,
             gstr3b_locked_through = CASE WHEN level = 'gstr3b_filed' AND gstr3b_locked_through IS NOT NULL
                                          THEN LEAST(gstr3b_locked_through, new_through)
                                          ELSE gstr3b_locked_through END,
             updated_at = now()
       WHERE id = reg.id
      RETURNING lock_epoch INTO epoch;
      INSERT INTO gst_period_lock_events (id, tenant_id, registration_id, lock_level, event,
                                          locked_through, lock_epoch, reason, created_by)
      VALUES (gen_random_uuid(), reg.tenant_id, reg.id, level, 'reopen', new_through, epoch,
              btrim(p_reason), p_user);
    END IF;
  END IF;

  RETURN snap;
END $$;

-- --- Item UQC -------------------------------------------------------------------------

ALTER TABLE items ADD COLUMN uqc TEXT CHECK (uqc ~ '^[A-Z]{3}$');

-- --- Supplier credit-note reference on our debit notes ---------------------------------

ALTER TABLE debit_notes
  ADD COLUMN supplier_note_number TEXT CHECK (length(btrim(supplier_note_number)) BETWEEN 1 AND 16),
  ADD COLUMN supplier_note_date   DATE,
  ADD CONSTRAINT debit_notes_supplier_note_pair
    CHECK ((supplier_note_number IS NULL) = (supplier_note_date IS NULL));

-- destructive-ok: DROP_TRIGGER — recreated immediately with the supplier note columns allowed
DROP TRIGGER debit_notes_guard ON debit_notes;
CREATE TRIGGER debit_notes_guard BEFORE UPDATE ON debit_notes FOR EACH ROW
  EXECUTE FUNCTION app.guard_document_update(
    'status', 'void_reason', 'voided_at', 'voided_by', 'print_count', 'printed_at',
    'updated_at', 'server_seq', 'registration_id', 'registration_resolution',
    'supplier_note_number', 'supplier_note_date');

SELECT app.grant_runtime_privileges();
