export function older(version: string, minimum: string | null) {
  const a = version.split('.'), b = minimum?.split('.') ?? []
  let delta = 0
  for (let i = 0; i < 4 && !delta; i++)delta = (a[i] ?? '0').localeCompare(b[i] ?? '0', 'en', { numeric: true })
  return delta < 0
}
