// Standardplanen ligger i data/default-plan.json og er den eneste kopi.
// Under udvikling hentes den med fetch. Når planlæggeren pakkes til én HTML-fil,
// lægger tools/bundle.mjs det samme JSON på globalThis.__DEFAULT_PLAN__ først,
// så filen er selvbærende og ikke laver netværkskald.

export async function loadDefaultPlan() {
  if (globalThis.__DEFAULT_PLAN__) return structuredClone(globalThis.__DEFAULT_PLAN__);
  const url = new URL('data/default-plan.json', document.baseURI);
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Kunne ikke hente standardplanen (${res.status})`);
  return res.json();
}
