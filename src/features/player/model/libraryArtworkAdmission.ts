/** Reserve required/resident leases before admitting bounded cold prefetch. */
export function admitLibraryArtwork<TEdge>(
  required: ReadonlyMap<string, TEdge>,
  optional: ReadonlyMap<string, TEdge>,
  protectedPaths: ReadonlySet<string>,
  residentLimit = Infinity,
  optionalLimit = optional.size,
): Map<string, TEdge> {
  // The detail panel already bounds optional work by its measured scroll window.
  // Only a caller with a separate resident cap needs to count reserved slots.
  let allowance = optionalLimit
  if (residentLimit !== Infinity) {
    let reserved = required.size
    for (const key of protectedPaths) if (!required.has(key)) reserved++
    allowance = Math.min(allowance, residentLimit - reserved)
  }
  const desired = new Map(required)
  let admitted = 0
  for (const [key, edge] of optional) {
    // Pins protect existing images; they do not create another cold read.
    if (required.has(key) || protectedPaths.has(key)) continue
    if (admitted >= allowance) break
    desired.set(key, edge)
    admitted += 1
  }
  return desired
}
