"use client";

import useSWR from "swr";
import { swrFetcher } from "@/lib/api-client";
import { helpMailto, type SupportSender } from "@/lib/support-contact";

/** Link for the help email, with the signed-in owner's details filled in.
 * /help is also open to signed-out visitors and operators: they get the same email with blank details. */
export function useHelpMailto() {
  const { data } = useSWR<SupportSender>("/api/layout", swrFetcher, { shouldRetryOnError: false });
  return helpMailto(data);
}
