import { and, eq, getTableColumns, isNull } from "drizzle-orm";
import { format } from "date-fns";
import { db, schema } from "@/lib/db";
import { parseLocalIsoDate } from "@/lib/dates";

export async function loadPriorityPlans(userId: string, conn: Pick<typeof db, "select"> = db) {
  const { creditCardCommitments: plans, transactions, investmentTransfers: transfers, envelopes, goals } = schema;
  const rows = await conn.select({
    ...getTableColumns(plans),
    expenseDate: transactions.date,
    expenseNote: transactions.note,
    expenseEnvelope: envelopes.name,
    fixedExpenseId: transactions.fixedExpenseId,
    sourceGoalId: transactions.goalId,
    sourceGoalName: goals.name,
    transferDate: transfers.transferDate,
    paycheckFundedCents: transfers.paycheckFundedCents,
  }).from(plans)
    .leftJoin(transactions, and(eq(transactions.id, plans.sourceTransactionId), eq(transactions.userId, plans.userId)))
    .leftJoin(transfers, and(eq(transfers.id, plans.sourceInvestmentTransferId), eq(transfers.userId, plans.userId)))
    .leftJoin(envelopes, and(eq(envelopes.id, transactions.envelopeId), eq(envelopes.userId, plans.userId)))
    .leftJoin(goals, and(eq(goals.id, transactions.goalId), eq(goals.userId, plans.userId)))
    .where(and(eq(plans.userId, userId), isNull(plans.archivedAt)))
    .orderBy(plans.dueDate);

  return rows.map(({ expenseDate, expenseNote, expenseEnvelope, fixedExpenseId, sourceGoalName, transferDate, paycheckFundedCents, ...plan }) => {
    const sourceDate = transferDate ?? expenseDate;
    let name = plan.name;
    if (transferDate) {
      name = paycheckFundedCents === null ? "Investment" : "Additional investment";
    } else if (expenseDate && !fixedExpenseId) {
      name = expenseNote?.trim() || expenseEnvelope || sourceGoalName || plan.name;
    }
    if (sourceDate) name += ` (${format(parseLocalIsoDate(sourceDate), "MMM d, yyyy")})`;
    return { ...plan, name, sourceDate };
  });
}
