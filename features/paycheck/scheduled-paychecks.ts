import { format } from "date-fns";
import { db, schema } from "@/lib/db";
import { getUserToday } from "@/lib/user-timezone";
import { lockAllocationOwner } from "@/features/allocations/server";
import { loadFinancialConfiguration, SCHEDULED_PAYCHECK_SOURCE } from "@/features/financial-settings/server";

/** Materialize arrived paydays using the amounts that applied on those dates. */
export async function syncScheduledPaychecks(userId: string) {
    return db.transaction(async tx => {
        await lockAllocationOwner(tx, userId);
        const today = await getUserToday(userId, tx);
        const todayIso = format(today, "yyyy-MM-dd");
        const configuration = await loadFinancialConfiguration(userId, tx);
        const trackingStart = configuration.at(todayIso).settings.trackingStartDate;
        const recorded = configuration.paycheckRows.filter(row => row.date <= todayIso);
        const recordedDates = new Set(recorded.map(row => row.date));
        const missing = configuration.paydays(trackingStart, todayIso)
            .filter(date => !recordedDates.has(date));
        if (missing.length === 0) return { today, configuration, paychecks: recorded };
        const added = await tx.insert(schema.paychecks).values(missing.map(date => ({
            userId, date, amountCents: configuration.scheduledPaycheckAmount(date),
            source: SCHEDULED_PAYCHECK_SOURCE, isPosted: true,
        }))).returning();
        return { today, configuration, paychecks: [...recorded, ...added] };
    });
}
