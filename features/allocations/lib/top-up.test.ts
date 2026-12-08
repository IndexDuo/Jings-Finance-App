import { expect, it } from "vitest";
import { allocationTopUpCents } from "./top-up";

it("tops up two recoveries and leaves the rest available to an unrestricted destination", () => {
    const rent = allocationTopUpCents(52500, 0, 8025);
    const investment = allocationTopUpCents(52500 - rent, 0, 11050);
    expect([rent, investment, allocationTopUpCents(52500 - rent - investment, 0)])
        .toEqual([8025, 11050, 33425]);
});

it("uses the smaller of available cash and the amount still needed", () => {
    expect(allocationTopUpCents(2000, 0, 8025)).toBe(2000);
    expect(allocationTopUpCents(52500, 3000, 8025)).toBe(5025);
    expect(allocationTopUpCents(52500, 8025, 8025)).toBe(0);
    expect(allocationTopUpCents(-1, 0)).toBe(0);
});
