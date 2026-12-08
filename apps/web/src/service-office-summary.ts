import { api, items } from "./api.js";

/**
 * BUNDLE06-R5 C2 / F-011: per-service fee/time summary across
 * participating offices, for the catalog cards. One request to the
 * aggregate endpoint GET /services/summaries — the server aggregates the
 * same published-policy rows the office detail endpoint reads, so the
 * numbers cannot drift from the per-office view. Only offices that have
 * actually published a fee policy for the service contribute — nothing
 * is inferred or filled in. Loaded once per page session and shared by
 * every card grid (portal catalog, home, related services).
 *
 * (Before F-011 this was /offices?pageSize=100 plus one detail request
 * per office, 11+ requests per page load refired on every navigation —
 * the burst that caused QAFIX-01's net::ERR_INSUFFICIENT_RESOURCES.)
 */
export interface ServiceOfficeSummary {
  feeMinMinor: number;
  feeMaxMinor: number;
  daysMin: number | null;
  daysMax: number | null;
  /** Offices that published a policy for this service. */
  offices: number;
  /**
   * R30 live-QA bugfix (BUG-1): the aggregate is a CROSS-OFFICE range —
   * the chairman SERVICE fee only. The payable total adds the owner's
   * platform-wide SYSTEM fee on top, from the same resolver every other
   * fee surface reads. The totals below are service + system, so no card
   * may show the service leg alone as if it were the total.
   */
  scope: "cross-office";
  systemFeeBnMinor: number;
  systemFeeEnMinor: number;
  systemFeeSource: string | null;
  totalFeeBnMinMinor: number;
  totalFeeBnMaxMinor: number;
  totalFeeEnMinMinor: number;
  totalFeeEnMaxMinor: number;
  totalFeeBilingualMinMinor: number;
  totalFeeBilingualMaxMinor: number;
}

let cache: Promise<Map<number, ServiceOfficeSummary>> | null = null;

export function loadServiceOfficeSummaries(): Promise<
  Map<number, ServiceOfficeSummary>
> {
  if (!cache) {
    cache = (async () => {
      const map = new Map<number, ServiceOfficeSummary>();
      try {
        for (const row of items(await api("/services/summaries"))) {
          const no = row.serviceNo ?? row.service_no;
          if (!no) continue;
          map.set(no, {
            feeMinMinor: row.feeMinMinor,
            feeMaxMinor: row.feeMaxMinor,
            daysMin: row.daysMin ?? null,
            daysMax: row.daysMax ?? null,
            offices: row.offices,
            // R30 (BUG-1): the system leg + totals ride the same resolver
            // response. The system fee is platform-wide, so when the API
            // omits it (older response shape) the card falls back to the
            // service-only range rather than inventing a system fee — the
            // breakdown lines in kit.tsx then stay silent about a total.
            scope: "cross-office",
            systemFeeBnMinor: Number(row.systemFeeBnMinor ?? 0),
            systemFeeEnMinor: Number(row.systemFeeEnMinor ?? 0),
            systemFeeSource: row.systemFeeSource ?? null,
            totalFeeBnMinMinor: Number(
              row.totalFeeBnMinMinor ?? row.feeMinMinor,
            ),
            totalFeeBnMaxMinor: Number(
              row.totalFeeBnMaxMinor ?? row.feeMaxMinor,
            ),
            totalFeeEnMinMinor: Number(
              row.totalFeeEnMinMinor ?? row.feeMinMinor,
            ),
            totalFeeEnMaxMinor: Number(
              row.totalFeeEnMaxMinor ?? row.feeMaxMinor,
            ),
            totalFeeBilingualMinMinor: Number(
              row.totalFeeBilingualMinMinor ?? row.feeMinMinor,
            ),
            totalFeeBilingualMaxMinor: Number(
              row.totalFeeBilingualMaxMinor ?? row.feeMaxMinor,
            ),
          });
        }
      } catch {
        /* Summaries are an enhancement: on any failure the cards fall
           back to the honest "not yet published" line. */
      }
      return map;
    })();
  }
  return cache;
}
