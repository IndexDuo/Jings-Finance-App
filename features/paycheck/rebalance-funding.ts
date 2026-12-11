import { and, eq, isNull, lt, sql } from "drizzle-orm";
import { db, schema } from "@/lib/db";
import { fundUncoveredPlanPurchases } from "@/features/goals/purchase-recovery";
import { computeCurrentPaycheckWaterfall } from "./lib/current-waterfall";
import { loadPaycheckState } from "./server";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/** Re-run the current waterfall with reversible automatic funding available
 * again. The caller holds the owner lock and saves the paycheck in the same
 * transaction. Previous paydays and allocations from other sources stay put. */
export async function rebalancePaycheckFunding(tx: Tx, userId: string, today: string) {
    const summary = await loadPaycheckState(userId, today, tx);
    const { periodStartIso: payDate, goalSummaries, cardRows, currentGoalTransferRows, currentCardFundingRows } = summary;
    const savingByGoal = new Map(currentGoalTransferRows.map(row => [row.goalId, row]));
    const fundingByRecovery = new Map(currentCardFundingRows.map(row => [row.commitmentId, row]));
    const finishedGoals = new Set(goalSummaries.filter(goal => goal.finished).map(goal => goal.id));
    const legacyReserves = currentGoalTransferRows.length ? await tx.select({
        goalId: schema.transactions.goalId,
        amountCents: sql<number>`sum(-${schema.transactions.amountCents})`,
    }).from(schema.transactions).where(and(
        eq(schema.transactions.userId, userId), isNull(schema.transactions.planFundingCents),
        eq(schema.transactions.fundingStatus, "covered"), lt(schema.transactions.amountCents, 0),
    )).groupBy(schema.transactions.goalId) : [];
    const reservedByGoal = new Map(legacyReserves.map(row => [row.goalId, Number(row.amountCents)]));

    const goals = goalSummaries.filter(goal => !goal.archivedAt && !goal.isPaused && goal.savingStartDate);
    const recoveries = cardRows.filter(row => !row.completedAt &&
        (!fundingByRecovery.has(row.id) || fundingByRecovery.get(row.id)?.kind === "paycheck-reserve"));
    const releasedSavings = new Map(goals.map(goal => [goal.id, Math.min(
        savingByGoal.get(goal.id)?.amountCents ?? 0,
        Math.max(0, goal.currentCents - (reservedByGoal.get(goal.id) ?? 0)),
    )]));
    const releasedRecoveries = new Map(recoveries.map(row => [row.id,
        row.sourceGoalId && finishedGoals.has(row.sourceGoalId) ? 0
            : Math.min(row.fundedCents, fundingByRecovery.get(row.id)?.amountCents ?? 0),
    ]));
    const protectedCents =
        currentGoalTransferRows.reduce((sum, row) => sum + row.amountCents - (releasedSavings.get(row.goalId) ?? 0), 0) +
        currentCardFundingRows.reduce((sum, row) => sum + row.amountCents - (releasedRecoveries.get(row.commitmentId) ?? 0), 0);

    const proposal = computeCurrentPaycheckWaterfall({
        ...summary.waterfallInput,
        takeHomeCents: summary.income.baselineCents - protectedCents,
        extraIncomeCents: 0,
        allocatedInvestmentCents: 0,
        currentIncomeInvestmentCents: 0,
        uninvestedCents: 0,
        goalRows: goals.map(goal => ({ ...goal, currentCents: goal.currentCents - (releasedSavings.get(goal.id) ?? 0) })),
        cardRows: recoveries.map(row => ({ ...row, fundedCents: row.fundedCents - (releasedRecoveries.get(row.id) ?? 0) })),
        currentGoalTransferRows: [],
        currentCardFundingRows: [],
    });
    const planned = new Map(proposal.steps.flatMap(step => step.id && (step.kind === "debt" || step.kind === "goal")
        ? [[`${step.kind}:${step.id}`, step.amountCents] as const] : []));

    for (const row of recoveries) {
        const prior = fundingByRecovery.get(row.id);
        const delta = (planned.get(`debt:${row.id}`) ?? 0) - (releasedRecoveries.get(row.id) ?? 0);
        if (!delta) continue;
        const amountCents = (prior?.amountCents ?? 0) + delta;
        const note = `Adjusted for paycheck ${payDate}`;
        if (prior) {
            await tx.update(schema.creditCardFundingEvents).set({ amountCents, note })
                .where(and(eq(schema.creditCardFundingEvents.userId, userId), eq(schema.creditCardFundingEvents.id, prior.id)));
        } else {
            await tx.insert(schema.creditCardFundingEvents).values({
                userId, payDate, commitmentId: row.id, kind: "paycheck-reserve", amountCents, note,
            });
        }
        await tx.update(schema.creditCardCommitments).set({ fundedCents: row.fundedCents + delta })
            .where(and(eq(schema.creditCardCommitments.userId, userId), eq(schema.creditCardCommitments.id, row.id)));
    }
    for (const goal of goals) {
        const prior = savingByGoal.get(goal.id);
        const delta = (planned.get(`goal:${goal.id}`) ?? 0) - (releasedSavings.get(goal.id) ?? 0);
        if (!delta) continue;
        const amountCents = (prior?.amountCents ?? 0) + delta;
        if (prior) {
            await tx.update(schema.goalSavingTransfers).set({ amountCents })
                .where(and(eq(schema.goalSavingTransfers.userId, userId), eq(schema.goalSavingTransfers.id, prior.id)));
        } else {
            await tx.insert(schema.goalSavingTransfers).values({ userId, goalId: goal.id, payDate, amountCents });
        }
        await tx.insert(schema.goalFundingEvents).values({
            userId, goalId: goal.id, kind: delta > 0 ? "automatic-saving" : "automatic-saving-reversal",
            amountCents: delta, note: `Adjusted for paycheck ${payDate}`,
        });
        await tx.update(schema.goals).set({ currentCents: goal.currentCents + delta })
            .where(and(eq(schema.goals.userId, userId), eq(schema.goals.id, goal.id)));
        if (delta > 0) await fundUncoveredPlanPurchases(tx, userId, goal.id);
    }
}
