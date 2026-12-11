"use server";

import { and, eq, lte, ne } from "drizzle-orm";
import { format } from "date-fns";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { db, schema } from "@/lib/db";
import { getAppAuthUser } from "@/lib/supabase/app-user";
import { getUserToday } from "@/lib/user-timezone";
import { PublicActionError, actionError } from "@/lib/action-error";
import { lockAllocationOwner } from "@/features/allocations/server";
import { loadFinancialConfiguration, SCHEDULED_PAYCHECK_SOURCE } from "@/features/financial-settings/server";
import { syncInvestmentCash } from "@/features/investments/cash-sync";
import { rebalancePaycheckFunding } from "./rebalance-funding";

const correction = z.object({
    id: z.string().uuid(),
    amountCents: z.number().int().min(0).max(2_147_483_647),
});

export async function updateScheduledPaycheck(input: unknown) {
    const parsed = correction.safeParse(input);
    if (!parsed.success) return { ok: false as const, error: "Enter a valid paycheck amount." };
    const user = await getAppAuthUser();
    if (!user) return { ok: false as const, error: "Not signed in." };

    try {
        await db.transaction(async tx => {
            await lockAllocationOwner(tx, user.id);
            const today = format(await getUserToday(user.id, tx), "yyyy-MM-dd");
            const { id, amountCents } = parsed.data;
            const paycheck = and(eq(schema.paychecks.id, id), eq(schema.paychecks.userId, user.id),
                eq(schema.paychecks.source, SCHEDULED_PAYCHECK_SOURCE), eq(schema.paychecks.isPosted, true),
                lte(schema.paychecks.date, today));
            const [saved] = await tx.update(schema.paychecks).set({ amountCents })
                .where(and(paycheck, ne(schema.paychecks.amountCents, amountCents)))
                .returning({ date: schema.paychecks.date });
            if (!saved) {
                const [existing] = await tx.select({ id: schema.paychecks.id }).from(schema.paychecks).where(paycheck);
                if (!existing) throw new PublicActionError("Choose a payday that has arrived.");
                return;
            }
            // The current paycheck may already have an investment receipt. Its
            // transfer and existing cash assignments stay recorded.
            const configuration = await loadFinancialConfiguration(user.id, tx);
            if (saved.date === configuration.period(today).current) {
                await rebalancePaycheckFunding(tx, user.id, today);
                await syncInvestmentCash(user.id, today, tx);
            }
        });
    } catch (error) {
        return { ok: false as const, error: actionError(error, "Could not update paycheck.") };
    }
    revalidatePath("/log");
    revalidatePath("/log/calendar");
    revalidatePath("/paycheck");
    revalidatePath("/goals");
    revalidatePath("/projects", "layout");
    return { ok: true as const };
}
