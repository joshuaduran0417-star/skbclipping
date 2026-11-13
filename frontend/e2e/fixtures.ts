import { expect, test as base } from "@playwright/test";

export { expect };
export type { APIResponse, Page, Route } from "@playwright/test";

export const test = base.extend({
  page: async ({ page }, use) => {
    await page.addInitScript(() => {
      const getItem = Storage.prototype.getItem;
      Storage.prototype.getItem = function (key) {
        if (key.startsWith("supoclip:live-launch-shown:v1:")) return "1";
        return getItem.call(this, key);
      };
    });
    await use(page);
  },
});
