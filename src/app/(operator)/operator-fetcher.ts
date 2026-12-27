import { apiFetch } from "@/lib/api-client";

/** On a very weak network a request can hang for minutes. Give up, so the saved screen shows. */
export const operatorFetcher = <T>(path: string) => apiFetch<T>(path, { timeoutMs: 20_000 });
