import assert from 'node:assert/strict'
import test from 'node:test'
import { summarizeRasterFrames } from './raster-frames.mjs'

function raster(pid, layerId, sourceFrameNumber, ts, id, tdur) {
  return {
    name: 'RasterTask', ph: 'X', pid, ts, tdur, dur: 5000,
    args: { tileData: { layerId, sourceFrameNumber, tileId: { id_ref: id } } },
  }
}

test('groups out-of-order tiles by process, layer and earliest frame time', () => {
  const { layers, intervals, ungroupedTasks } = summarizeRasterFrames([
    raster(1, 0, 1, 41000, 'b', 10),
    raster(1, 0, 0, 0, 'a', 20),
    raster(1, 0, 1, 39999, 'a', 5),
    raster(2, 0, 1, 1, 'a', 10),
    raster(1, 1, 1, 1, 'a', 10),
    raster(1, 0, 2, 79999, 'b', undefined),
    raster(1, 0, 3, 199999, 'c', 7),
    { name: 'RasterTask', ph: 'X' },
    { name: 'Paint', ph: 'X' },
  ])
  assert.equal(layers, 3)
  assert.equal(ungroupedTasks, 1)
  assert.equal(intervals.first.groups, 3)
  assert.deepEqual(intervals.under40ms, {
    groups: 1, tasks: 2, threadUs: 15, missingThreadTime: 0,
    comparableIds: 2, idsSeenInPreviousGroup: 1,
  })
  assert.equal(intervals.from40to120ms.missingThreadTime, 1)
  assert.equal(intervals.from40to120ms.threadUs, 0)
  assert.equal(intervals.atLeast120ms.threadUs, 7)
})
