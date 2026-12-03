-- 0061: a business can become GST-registered after onboarding, and can correct a mistyped GSTIN.
--
-- 1. A document made without GST stays without GST. A bill a phone made before the business turned
--    GST on can reach the server after the registration exists (it was made offline, or on another
--    phone). Until now the trigger attached the outlet's registration to it anyway, and then refused
--    it because a no-GST bill has no seller GSTIN. A credit note against such a bill was refused the
--    same way. A 'non_gst' document now always resolves as 'non_gst', with no registration.
--
-- 2. app.correct_tenant_gstin(tenant, old, new) treats a changed GSTIN as a correction: the
--    registration keeps its id, dates, numbering and history, and its GSTIN becomes the new one on
--    every document and register that carries it as text, so all GST bills, credit notes and
--    reports come under the new GSTIN. It is refused (a reason code is returned, nothing changes)
--    once anything has gone to or come from the GST portal under the old GSTIN: a filed or locked
--    return, an e-invoice IRN, a GSTR-2B / ledger import, an amendment, advances, ITC movements, a
--    reverse-charge self-invoice. Those were reported to the government under the old GSTIN and
--    cannot be moved. Draft return periods of the old GSTIN are deleted; they are prepared again.
--
-- 3. app.guard_document_update lets that function, and only while it runs, rewrite the GSTIN
--    columns of issued documents (transaction-local setting app.gstin_correction).

SET LOCAL search_path = public, extensions;

-- ===========================================================================
-- 1. No-GST documents never take a registration
-- ===========================================================================

CREATE OR REPLACE FUNCTION app.gst_document_defaults() RETURNS TRIGGER
LANGUAGE plpgsql SET search_path = pg_catalog, public
AS $$
DECLARE
  reg      gst_registrations%ROWTYPE;
  outward  BOOLEAN := TG_TABLE_NAME IN ('invoices', 'credit_notes');
BEGIN
  -- Migration-only values never appear on a new document.
  IF NEW.supply_scenario = 'legacy_unclassified' OR NEW.registration_resolution = 'legacy_unresolved'
     OR NEW.rule_set_version = 'legacy' OR NEW.pos_provision = 'legacy' OR NEW.tax_point_provision = 'legacy' THEN
    RAISE EXCEPTION 'legacy values are reserved for migrated %', TG_TABLE_NAME USING ERRCODE = 'check_violation';
  END IF;

  -- tax_payable_by is authoritative; is_reverse_charge follows it (old callers send only the flag).
  IF NEW.tax_payable_by IS NULL THEN
    NEW.tax_payable_by := CASE WHEN NEW.is_reverse_charge THEN 'recipient' ELSE 'supplier' END;
  ELSE
    NEW.is_reverse_charge := NEW.tax_payable_by = 'recipient';
  END IF;

  -- Registration: none for a document made without GST (0061); otherwise the outlet's, when in
  -- force on the document date.
  IF NEW.registration_resolution IS NULL AND NEW.tax_mode = 'non_gst' THEN
    NEW.registration_resolution := 'non_gst';
  ELSIF NEW.registration_resolution IS NULL THEN
    SELECT r.* INTO reg FROM outlets o JOIN gst_registrations r ON r.id = o.registration_id
     WHERE o.id = NEW.outlet_id AND NEW.document_date >= r.effective_from
       AND (r.effective_to IS NULL OR NEW.document_date < r.effective_to);
    IF FOUND THEN
      NEW.registration_id := reg.id;
      NEW.registration_resolution := 'resolved';
    ELSE
      RAISE EXCEPTION 'outlet % has no GST registration in force on %', NEW.outlet_id, NEW.document_date
        USING ERRCODE = 'check_violation', CONSTRAINT = 'gst_document_registration';
    END IF;
  ELSIF NEW.registration_id IS NOT NULL THEN
    SELECT * INTO reg FROM gst_registrations WHERE id = NEW.registration_id;
  END IF;

  IF outward THEN
    IF NEW.registration_id IS NOT NULL AND NEW.supplier_gstin IS DISTINCT FROM reg.gstin THEN
      RAISE EXCEPTION 'seller GSTIN % on % does not match its registration %', NEW.supplier_gstin, TG_TABLE_NAME, reg.gstin
        USING ERRCODE = 'check_violation', CONSTRAINT = 'gst_document_seller_gstin';
    END IF;
    IF NEW.buyer_gst_treatment IS NULL THEN
      SELECT c.gst_treatment INTO NEW.buyer_gst_treatment FROM customers c WHERE c.id = NEW.customer_id;
      NEW.buyer_gst_treatment := COALESCE(NEW.buyer_gst_treatment,
        CASE WHEN NEW.customer_gstin IS NOT NULL THEN 'registered_regular' ELSE 'consumer' END);
    END IF;
  END IF;

  IF TG_TABLE_NAME = 'invoices' THEN
    IF NEW.document_type IS NULL AND NEW.tax_mode <> 'non_gst' THEN
      NEW.document_type := CASE NEW.tax_mode WHEN 'gst' THEN 'tax_invoice' ELSE 'bill_of_supply' END;
    END IF;
  END IF;

  IF TG_TABLE_NAME = 'credit_notes' THEN
    IF NEW.original_document_date IS NULL THEN
      SELECT i.document_date INTO NEW.original_document_date FROM invoices i WHERE i.id = NEW.original_invoice_id;
    END IF;
    IF NEW.recipient_itc_reversal_status IS NULL THEN
      NEW.recipient_itc_reversal_status := CASE
        WHEN NEW.buyer_gst_treatment IN ('registered_regular', 'registered_composition', 'sez_unit', 'sez_developer')
        THEN 'unknown' ELSE 'not_applicable' END;
    END IF;
  ELSIF TG_TABLE_NAME = 'debit_notes' THEN
    IF NEW.original_document_date IS NULL THEN
      SELECT b.document_date INTO NEW.original_document_date FROM purchase_bills b WHERE b.id = NEW.purchase_bill_id;
    END IF;
  END IF;
  RETURN NEW;
END $$;

-- ===========================================================================
-- 3. The immutability guard lets a GSTIN correction through, and nothing else
-- ===========================================================================

CREATE OR REPLACE FUNCTION app.guard_document_update() RETURNS TRIGGER
LANGUAGE plpgsql SET search_path = pg_catalog
AS $$
DECLARE
  allowed TEXT[] := TG_ARGV;
BEGIN
  -- Set only inside app.correct_tenant_gstin, for the length of its own statements.
  IF current_setting('app.gstin_correction', true) = 'on' THEN
    allowed := allowed || ARRAY['supplier_gstin', 'seller_snapshot', 'buyer_snapshot', 'gstin', 'updated_at'];
  END IF;
  IF (to_jsonb(NEW) - allowed) IS DISTINCT FROM (to_jsonb(OLD) - allowed) THEN
    RAISE EXCEPTION '% % is immutable once issued; only % may change',
      TG_TABLE_NAME, OLD.id, array_to_string(TG_ARGV, ', ')
      USING ERRCODE = 'restrict_violation';
  END IF;
  IF (to_jsonb(OLD) ->> 'status') = 'void' AND (to_jsonb(NEW) ->> 'status') IS DISTINCT FROM 'void' THEN
    RAISE EXCEPTION '% % is void and cannot be reinstated', TG_TABLE_NAME, OLD.id
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END $$;

-- ===========================================================================
-- 2. Correcting the business's GSTIN
-- ===========================================================================

-- Returns null when done, or why it was refused: 'other_state', 'not_found', 'gstin_in_use',
-- 'returns_filed', 'e_invoiced', 'gst_records'. A refusal changes nothing.
CREATE FUNCTION app.correct_tenant_gstin(p_tenant UUID, p_old TEXT, p_new TEXT) RETURNS TEXT
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public
AS $$
DECLARE
  reg gst_registrations%ROWTYPE;
BEGIN
  IF app.current_tenant_id() IS NOT NULL AND app.current_tenant_id() <> p_tenant THEN
    RAISE EXCEPTION 'cannot change registrations of another tenant' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF left(p_old, 2) <> left(p_new, 2) THEN
    RETURN 'other_state';
  END IF;

  SELECT * INTO reg FROM gst_registrations
   WHERE tenant_id = p_tenant AND gstin = p_old AND deleted_at IS NULL
   FOR UPDATE;
  IF NOT FOUND THEN
    RETURN 'not_found';
  END IF;
  IF EXISTS (SELECT 1 FROM gst_registrations WHERE gstin = p_new AND deleted_at IS NULL) THEN
    RETURN 'gstin_in_use';
  END IF;

  IF reg.gstr1_locked_through IS NOT NULL OR reg.gstr3b_locked_through IS NOT NULL
     OR EXISTS (SELECT 1 FROM gst_period_lock_events WHERE tenant_id = p_tenant AND registration_id = reg.id)
     OR EXISTS (SELECT 1 FROM gst_return_periods
                 WHERE tenant_id = p_tenant AND gstin = p_old AND status = 'filed')
     OR EXISTS (SELECT 1 FROM gst_return_snapshots WHERE tenant_id = p_tenant AND gstin = p_old) THEN
    RETURN 'returns_filed';
  END IF;

  IF EXISTS (SELECT 1 FROM invoices
              WHERE tenant_id = p_tenant AND registration_id = reg.id AND irn_state <> 'not_required')
     OR EXISTS (SELECT 1 FROM credit_notes
                 WHERE tenant_id = p_tenant AND registration_id = reg.id AND irn_state <> 'not_required') THEN
    RETURN 'e_invoiced';
  END IF;

  IF EXISTS (SELECT 1 FROM gstr2b_imports         WHERE tenant_id = p_tenant AND gstin = p_old)
     OR EXISTS (SELECT 1 FROM gst_ledger_imports  WHERE tenant_id = p_tenant AND gstin = p_old)
     OR EXISTS (SELECT 1 FROM gst_amendments      WHERE tenant_id = p_tenant AND gstin = p_old)
     OR EXISTS (SELECT 1 FROM gst_statement_balances WHERE tenant_id = p_tenant AND gstin = p_old)
     OR EXISTS (SELECT 1 FROM ims_actions         WHERE tenant_id = p_tenant AND gstin = p_old)
     OR EXISTS (SELECT 1 FROM itc_movements       WHERE tenant_id = p_tenant AND gstin = p_old)
     OR EXISTS (SELECT 1 FROM receipt_vouchers    WHERE tenant_id = p_tenant AND gstin = p_old)
     OR EXISTS (SELECT 1 FROM refund_vouchers     WHERE tenant_id = p_tenant AND gstin = p_old)
     OR EXISTS (SELECT 1 FROM advance_adjustments WHERE tenant_id = p_tenant AND gstin = p_old)
     OR EXISTS (SELECT 1 FROM rcm_self_invoices   WHERE tenant_id = p_tenant AND gstin = p_old) THEN
    RETURN 'gst_records';
  END IF;

  PERFORM set_config('app.gstin_correction', 'on', true);

  UPDATE gst_registrations SET gstin = p_new, updated_at = now() WHERE id = reg.id;
  UPDATE outlets SET gstin = p_new, updated_at = now() WHERE tenant_id = p_tenant AND gstin = p_old;

  -- Documents we issue: the seller GSTIN, as a column and in the seller snapshot.
  UPDATE invoices
     SET supplier_gstin = p_new,
         seller_snapshot = CASE WHEN seller_snapshot ->> 'gstin' = p_old
                                THEN jsonb_set(seller_snapshot, '{gstin}', to_jsonb(p_new)) ELSE seller_snapshot END,
         updated_at = now()
   WHERE tenant_id = p_tenant AND (supplier_gstin = p_old OR seller_snapshot ->> 'gstin' = p_old);
  UPDATE credit_notes
     SET supplier_gstin = p_new,
         seller_snapshot = CASE WHEN seller_snapshot ->> 'gstin' = p_old
                                THEN jsonb_set(seller_snapshot, '{gstin}', to_jsonb(p_new)) ELSE seller_snapshot END,
         updated_at = now()
   WHERE tenant_id = p_tenant AND (supplier_gstin = p_old OR seller_snapshot ->> 'gstin' = p_old);
  UPDATE sales_debit_notes
     SET supplier_gstin = p_new,
         seller_snapshot = CASE WHEN seller_snapshot ->> 'gstin' = p_old
                                THEN jsonb_set(seller_snapshot, '{gstin}', to_jsonb(p_new)) ELSE seller_snapshot END,
         updated_at = now()
   WHERE tenant_id = p_tenant AND (supplier_gstin = p_old OR seller_snapshot ->> 'gstin' = p_old);
  UPDATE financial_credit_notes
     SET seller_snapshot = jsonb_set(seller_snapshot, '{gstin}', to_jsonb(p_new)), updated_at = now()
   WHERE tenant_id = p_tenant AND seller_snapshot ->> 'gstin' = p_old;
  UPDATE estimates
     SET seller_snapshot = jsonb_set(seller_snapshot, '{gstin}', to_jsonb(p_new)), updated_at = now()
   WHERE tenant_id = p_tenant AND seller_snapshot ->> 'gstin' = p_old;
  UPDATE sales_orders
     SET seller_snapshot = jsonb_set(seller_snapshot, '{gstin}', to_jsonb(p_new)), updated_at = now()
   WHERE tenant_id = p_tenant AND seller_snapshot ->> 'gstin' = p_old;
  UPDATE proforma_invoices
     SET seller_snapshot = jsonb_set(seller_snapshot, '{gstin}', to_jsonb(p_new)), updated_at = now()
   WHERE tenant_id = p_tenant AND seller_snapshot ->> 'gstin' = p_old;
  UPDATE delivery_challans
     SET seller_snapshot = jsonb_set(seller_snapshot, '{gstin}', to_jsonb(p_new)), updated_at = now()
   WHERE tenant_id = p_tenant AND seller_snapshot ->> 'gstin' = p_old;

  -- Documents we receive: the business is the buyer.
  UPDATE purchase_bills
     SET buyer_snapshot = jsonb_set(buyer_snapshot, '{gstin}', to_jsonb(p_new)), updated_at = now()
   WHERE tenant_id = p_tenant AND buyer_snapshot ->> 'gstin' = p_old;
  UPDATE debit_notes
     SET buyer_snapshot = jsonb_set(buyer_snapshot, '{gstin}', to_jsonb(p_new)), updated_at = now()
   WHERE tenant_id = p_tenant AND buyer_snapshot ->> 'gstin' = p_old;

  -- Input tax credit is the new GSTIN's.
  UPDATE itc_register SET gstin = p_new, updated_at = now() WHERE tenant_id = p_tenant AND gstin = p_old;

  -- Unfiled return periods were worked out under the old GSTIN; they are prepared again.
  DELETE FROM gst_return_periods WHERE tenant_id = p_tenant AND gstin = p_old AND status <> 'filed';

  PERFORM set_config('app.gstin_correction', '', true);
  RETURN NULL;
END $$;

SELECT app.grant_runtime_privileges();
