import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { MissingRateAlert } from "@/components/missing-rate-alert";

it("links to the site and identifies the missing rates and hours", () => {
  const html = renderToStaticMarkup(createElement(MissingRateAlert, {
    sites: [{ id: "a&b", name: "East yard", missing: ["Bucket", "Breaker"], hours: 6.5 }],
  }));
  expect(html).toContain('role="alert"');
  expect(html).toContain("/site-analysis/detail?id=a%26b");
  expect(html).toContain("East yard");
  expect(html).toContain("Bucket &amp; Breaker");
  expect(html).toContain("6.5");
});

it("hides the warning once rates cover the work", () => {
  expect(renderToStaticMarkup(createElement(MissingRateAlert, { sites: [] }))).toBe("");
});
