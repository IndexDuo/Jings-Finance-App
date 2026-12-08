import { and, eq, isNotNull, lt, desc } from "drizzle-orm";
import { db, schema } from "@/lib/db";
import { loadPlanSummaries } from "@/features/goals/server";
import { loadPlanCompletionPreview } from "@/features/goals/completion-server";

export async function loadProjects(userId: string) {
  const [plans, views, purchases] = await Promise.all([
    loadPlanSummaries(userId),
    db.select().from(schema.projectViews).where(eq(schema.projectViews.userId, userId)),
    db.select({ id: schema.transactions.id, goalId: schema.transactions.goalId, date: schema.transactions.date, note: schema.transactions.note, amountCents: schema.transactions.amountCents, paymentMethod: schema.transactions.paymentMethod })
      .from(schema.transactions).where(and(eq(schema.transactions.userId, userId), isNotNull(schema.transactions.goalId), lt(schema.transactions.amountCents, 0))).orderBy(desc(schema.transactions.date), desc(schema.transactions.id)),
  ]);
  return Promise.all(plans.map(async plan => {
    const view = views.find(v => v.goalId === plan.id);
    // Display only uncommitted, funded savings. Legacy covered purchases and
    // outstanding recoveries can still reserve part of the stored balance.
    // Reuse the read-only completion calculation; never release money here.
    const preview = view && !plan.archivedAt && !plan.finished
      ? await loadPlanCompletionPreview(userId, plan.id) : null;
    const spendableCents = Math.min(plan.fundingSummary.futureSavedCents,
      preview?.releaseCents ?? 0);
    return { id: plan.id, name: plan.name, emoji: plan.emoji, targetCents: plan.targetCents,
      targetDate: plan.targetDate, archived: Boolean(plan.archivedAt), isProject: Boolean(view),
      finished: plan.finished,
      availableCents: plan.fundingSummary.futureSavedCents, spendableCents, spentCents: plan.purchaseCents,
      fundedCents: plan.fundingSummary.totalFundedCents,
      remainingCents: plan.fundingSummary.totalRemainingCents,
      groups: view?.groups ?? [],
      purchases: purchases.filter(p => p.goalId === plan.id).map(p => ({ ...p, groupId: view?.purchaseGroups[p.id] ?? null })),
    };
  }));
}

export type ProjectRow = Awaited<ReturnType<typeof loadProjects>>[number];
