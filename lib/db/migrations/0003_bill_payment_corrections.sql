-- The payment and its receipt can change together. Their identity, original
-- reserve, funding journal, and assignments all survive a correction.
CREATE OR REPLACE FUNCTION finance_private.guard_settled_bill_payment()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF EXISTS (SELECT FROM public.bill_settlements WHERE payment_id = OLD.id) AND
     (TG_OP = 'DELETE' OR
      (NEW.id, NEW.user_id, NEW.fixed_expense_id, NEW.due_date, NEW.transaction_id)
      IS DISTINCT FROM
      (OLD.id, OLD.user_id, OLD.fixed_expense_id, OLD.due_date, OLD.transaction_id)) THEN
    RAISE EXCEPTION 'A settled payment must keep its original occurrence';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$;

-- Keep the original insert and delete checks. Only the receipt amounts may
-- change, and the existing table constraints still verify all three totals.
DROP TRIGGER guard_bill_history ON public.bill_settlements;
CREATE TRIGGER guard_bill_history BEFORE INSERT OR DELETE ON public.bill_settlements
FOR EACH ROW EXECUTE FUNCTION finance_private.guard_bill_history();

CREATE FUNCTION finance_private.guard_bill_receipt_correction()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF (NEW.id, NEW.user_id, NEW.payment_id, NEW.fixed_expense_id, NEW.due_date,
      NEW.settled_date, NEW.reserved_cents) IS DISTINCT FROM
     (OLD.id, OLD.user_id, OLD.payment_id, OLD.fixed_expense_id, OLD.due_date,
      OLD.settled_date, OLD.reserved_cents) THEN
    RAISE EXCEPTION 'A bill correction must keep its receipt and original reserve';
  END IF;
  IF NEW.actual_cents IS DISTINCT FROM
     (SELECT actual_cents FROM public.fixed_expense_payments WHERE id = NEW.payment_id) THEN
    RAISE EXCEPTION 'Bill receipt must match its payment';
  END IF;
  IF NEW.released_cents < (SELECT coalesce(sum(amount_cents), 0)
       FROM public.paycheck_allocations WHERE released_bill_id = NEW.id) THEN
    RAISE EXCEPTION 'Bill release has already been assigned';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION finance_private.guard_bill_receipt_correction() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER guard_bill_receipt_correction BEFORE UPDATE ON public.bill_settlements
FOR EACH ROW EXECUTE FUNCTION finance_private.guard_bill_receipt_correction();

-- Reject a partial correction even if a caller writes the payment directly.
CREATE FUNCTION finance_private.check_bill_payment_receipt()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF EXISTS (SELECT FROM public.bill_settlements s
             JOIN public.fixed_expense_payments p ON p.id = s.payment_id
             WHERE p.id = NEW.id AND p.actual_cents <> s.actual_cents) THEN
    RAISE EXCEPTION 'Bill payment correction requires a matching receipt';
  END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION finance_private.check_bill_payment_receipt() FROM PUBLIC, anon, authenticated;
CREATE CONSTRAINT TRIGGER check_bill_payment_receipt AFTER UPDATE ON public.fixed_expense_payments
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (OLD.actual_cents <> NEW.actual_cents)
EXECUTE FUNCTION finance_private.check_bill_payment_receipt();
