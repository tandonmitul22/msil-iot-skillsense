/* Enterprise coverage check (W5b): a training marked "Enterprise training (required for everyone)" in Add training
   or Edit training must be in every shop's training list. Pure, so it runs under `npm run test:unit` (node:test). */

export type EnterpriseRow = { shopId: string; code: string; name: string; enterprise?: boolean; closed?: boolean };

/** Approved (live) enterprise trainings of the plant that the shop's working list does not have. Matched by `key`
    of the name (the library's name key), since every shop gives its trainings its own codes. One line per name. */
export function missingEnterprise(shopId: string, live: EnterpriseRow[], shopList: EnterpriseRow[], key: (name: string) => string): EnterpriseRow[] {
  const have = new Set(shopList.filter((t) => !t.closed).map((t) => key(t.name)));
  const seen = new Set<string>();
  return live.filter((t) => {
    const k = key(t.name);
    if (!t.enterprise || t.closed || t.shopId === shopId || have.has(k) || seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}
