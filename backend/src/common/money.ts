/** Money helpers. Storage is integer minor units (piastres). */
export const toMinor = (egp: number) => Math.round(egp * 100);
export const toEgp = (minor: number) => minor / 100;
