import { after } from "next/server";

/** Runs `task` once the response has been sent. Outside a Next request scope
 * (unit tests, scripts) `after()` is unavailable and the task just runs in the
 * background instead. */
export function runAfterResponse(task: () => Promise<void>) {
  try {
    after(task);
  } catch {
    void task();
  }
}
