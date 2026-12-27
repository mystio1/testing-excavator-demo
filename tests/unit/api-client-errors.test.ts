import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError, apiFetch } from "@/lib/api-client";

const answer = (body: string, status: number) => vi.stubGlobal("fetch", async () => new Response(body, { status }));
const failure = () => apiFetch("/api/x").then(() => null, (e: unknown) => e as ApiError);

describe("what the user reads when the server's answer is not JSON", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("never shows the code of the host's own error page", async () => {
    answer("<!DOCTYPE html><html><body>502 Bad Gateway</body></html>", 502);
    const error = await failure();
    expect(error).toBeInstanceOf(ApiError);
    expect(error?.status).toBe(502);
    expect(error?.message).toBe("The server is not answering right now. Please try again in a minute.");
  });

  it("still shows a plain sentence, and the app's own error messages", async () => {
    answer("Too many requests", 429);
    expect((await failure())?.message).toBe("Too many requests");
    answer(JSON.stringify({ error: "Wrong email/phone or password" }), 401);
    expect((await failure())?.message).toBe("Wrong email/phone or password");
  });
});
