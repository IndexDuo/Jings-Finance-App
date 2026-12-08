// The limit includes the amount already assigned in the saved allocation when
// editing. The draft can use only what is still available in the sheet.
export function allocationTopUpCents(
    remainingCents: number,
    draftCents: number,
    limitCents = Infinity,
): number {
    return Math.max(0, Math.min(remainingCents, limitCents - draftCents));
}
