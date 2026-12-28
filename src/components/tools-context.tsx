"use client";

import { createContext, useContext } from "react";
import { ATTACHMENT_VALUES } from "@/lib/attachments";

const ToolsContext = createContext<readonly string[]>(ATTACHMENT_VALUES);

/** Gives every tool picker below it the business's tools: the standard ones and those added to a site's
 * rates. `tools` is missing in an older saved response, which leaves the standard ones. */
export function ToolsProvider({ tools, children }: { tools?: string[]; children: React.ReactNode }) {
  return <ToolsContext value={tools?.length ? tools : ATTACHMENT_VALUES}>{children}</ToolsContext>;
}

export const useTools = () => useContext(ToolsContext);
