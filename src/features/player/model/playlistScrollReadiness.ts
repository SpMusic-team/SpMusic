// Prepare at least one screen and six rows on either side: a five-row wheel
// step must reveal already mounted, decoded covers, including partial rows.
export const PLAYLIST_READY_ROWS = 6

// Other library views prepare only the wheel-sized row buffer, rather than a
// whole extra screen in compact layouts. Actual columns determine item count.
export function collectionReadyMargin(rowStride: number) {
  return rowStride * PLAYLIST_READY_ROWS
}

export function playlistReadyMargin(viewportHeight: number, rowStride: number) {
  return Math.max(viewportHeight, rowStride * PLAYLIST_READY_ROWS)
}
