-- 0059: GSTR-2B matches may pair a 2B credit note with one of our purchase debit notes.
--
-- Table contract:
--   gstr2b_matches.debit_note_id   our debit note a 2B supplier credit note matched (null otherwise).
--                                  A match has a 2B row, a bill or a debit note; one debit note has
--                                  at most one conclusion per import. 'missing_in_books' has neither a
--                                  bill nor a debit note.
-- No existing data changes.

SET LOCAL search_path = public, extensions;

ALTER TABLE gstr2b_matches ADD COLUMN debit_note_id UUID;
ALTER TABLE gstr2b_matches
  ADD CONSTRAINT gstr2b_matches_debit_note_fk FOREIGN KEY (tenant_id, debit_note_id) REFERENCES debit_notes (tenant_id, id);

-- The unnamed side checks from 0018 are replaced so a debit note counts as a side.
DO $$
DECLARE c TEXT;
BEGIN
  FOR c IN
    SELECT conname FROM pg_constraint
     WHERE conrelid = 'public.gstr2b_matches'::regclass AND contype = 'c'
       AND (pg_get_constraintdef(oid) LIKE '%gstr2b_invoice_id IS NOT NULL%'
            OR pg_get_constraintdef(oid) LIKE '%missing_in_books%purchase_bill_id IS NULL%')
  LOOP
    -- destructive-ok: DROP_CONSTRAINT — replaced just below with the debit-note-aware version
    EXECUTE format('ALTER TABLE public.gstr2b_matches DROP CONSTRAINT %I', c);
  END LOOP;
END $$;

ALTER TABLE gstr2b_matches
  ADD CONSTRAINT gstr2b_matches_has_side
    CHECK (gstr2b_invoice_id IS NOT NULL OR purchase_bill_id IS NOT NULL OR debit_note_id IS NOT NULL),
  ADD CONSTRAINT gstr2b_matches_missing_in_books_no_doc
    CHECK (match_type <> 'missing_in_books' OR (purchase_bill_id IS NULL AND debit_note_id IS NULL));

CREATE UNIQUE INDEX gstr2b_matches_debit_note_uq
  ON gstr2b_matches (tenant_id, import_id, debit_note_id)
  WHERE debit_note_id IS NOT NULL;

SELECT app.grant_runtime_privileges();
