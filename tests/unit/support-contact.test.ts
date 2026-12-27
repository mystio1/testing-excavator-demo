import { describe, expect, it } from "vitest";
import { helpMailto } from "@/lib/support-contact";

const bodyOf = (href: string) => new URL(href).searchParams.get("body");

describe("helpMailto", () => {
  it("fills in who is writing and leaves room for the reason", () => {
    const href = helpMailto({ businessCode: "Y56SFB", ownerName: "Asha & Sons", ownerPhone: "+91 9000000001" });
    expect(href).toMatch(/^mailto:Trackmarg@gmail\.com\?subject=Help%20with%20TrackMarg&body=/);
    expect(bodyOf(href)).toBe(
      "Hello TrackMarg Support,\r\n\r\nBusiness Code: Y56SFB\r\nAdmin Name: Asha & Sons\r\nPhone Number: +91 9000000001\r\n\r\nReason to contact:\r\n\r\n",
    );
  });

  it("leaves the details blank when nobody is signed in", () => {
    expect(bodyOf(helpMailto())).toContain("Business Code: \r\nAdmin Name: \r\nPhone Number: \r\n");
  });
});
