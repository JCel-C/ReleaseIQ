"use client";

import { createContext, useContext, useMemo, type ReactNode } from "react";
import { METHODOLOGIES, summarizeMethodology, type MethodologySummary } from "@/lib/methodology";

/** The methodologies this organisation can choose from (built-ins + its own), passed from the server. */
const Ctx = createContext<MethodologySummary[]>(METHODOLOGIES.map(summarizeMethodology));

export function MethodologyListProvider({ value, children }: { value: MethodologySummary[]; children: ReactNode }) {
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useMethodologies() {
  const list = useContext(Ctx);
  return useMemo(() => ({ list, byId: new Map(list.map((m) => [m.id, m])) }), [list]);
}

/** Options grouped as built-in and "your organisation's". */
export function MethodologyOptions({ list }: { list: MethodologySummary[] }) {
  const own = list.filter((m) => m.custom);
  return (
    <>
      {own.length > 0 && (
        <optgroup label="Your organisation's">
          {own.map((x) => <option key={x.id} value={x.id}>{x.name} (v{x.version})</option>)}
        </optgroup>
      )}
      <optgroup label="Built-in">
        {list.filter((m) => !m.custom).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
      </optgroup>
    </>
  );
}
