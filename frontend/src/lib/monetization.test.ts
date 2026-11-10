import { monetizationEnabled } from "./monetization";

describe("monetization", () => {
  it("is disabled for the hosted app", () => {
    expect(monetizationEnabled).toBe(false);
  });
});
