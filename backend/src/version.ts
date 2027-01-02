export function older(version: string | null | undefined, minimum: string | null) {
  if (!version) return false
  const a = version.split('.'), b = minimum?.split('.') ?? []
  let delta = 0
  for (let i = 0; i < 4 && !delta; i++)delta = (a[i] ?? '0').localeCompare(b[i] ?? '0', 'en', { numeric: true })
  return delta < 0
}
