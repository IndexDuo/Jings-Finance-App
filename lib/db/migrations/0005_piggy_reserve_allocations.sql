ALTER TABLE public.paycheck_allocations
  ADD COLUMN from_piggy boolean NOT NULL DEFAULT false,
  ADD CONSTRAINT allocation_piggy_source CHECK (
    NOT from_piggy OR (
      income_transaction_id IS NULL AND released_plan_id IS NULL
      AND released_bill_id IS NULL AND investment_transfer_id IS NULL
      AND assigned_pay_date IS NOT NULL AND target_kind IN ('envelope', 'investment')
    )
  );
