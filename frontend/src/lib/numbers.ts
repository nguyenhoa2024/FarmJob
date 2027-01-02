/** The whole number a field holds, or null. Plain digits only: "10e1" is 100 to the browser but 10 to parseInt. */
export function parseWhole(text: string, min: number, max: number): number | null {
  if (!/^\d+$/.test(text.trim())) return null;
  const n = Number(text);
  return n >= min && n <= max ? n : null;
}
