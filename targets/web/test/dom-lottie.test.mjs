import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { decodeLottie } from '../dom-lottie.mjs'

const fixture = (name) => readFileSync(new URL(`./fixtures/lottie/${name}.bin`, import.meta.url))

test('decodes the header, tables and markers of a compiled program', () => {
  const heart = decodeLottie(fixture('heart'))
  assert.deepEqual([heart.width, heart.height, heart.fps, heart.frameCount], [160, 160, 30, 48])
  assert.deepEqual(heart.markers, [
    { from: 0, to: 11, name: 'idle' },
    { from: 12, to: 47, name: 'burst' },
  ])
  for (const ops of heart.frames) {
    for (const [path, paint, matrix, alpha] of ops) {
      assert.ok(heart.paths[path] && heart.paints[paint] && heart.matrices[matrix] && alpha <= 255)
    }
  }
  const { commands, points } = heart.paths[0]
  const pointCount = commands.reduce((sum, command) => sum + [1, 1, 3, 0][command], 0)
  assert.equal(points.length, pointCount * 2)
})

test('an unchanged frame reuses the previous frame', () => {
  const heart = decodeLottie(fixture('heart'))
  assert.equal(heart.frames[1], heart.frames[0])
  assert.notEqual(heart.frames[12], heart.frames[11])
})

test('bytes that are not a v1 program are refused', () => {
  assert.throws(() => decodeLottie(new TextEncoder().encode('<!doctype html><html></html>'.padEnd(64))), /Not a compiled Lottie program/)
  const future = new Uint8Array(fixture('check'))
  future[4] = 2
  assert.throws(() => decodeLottie(future.buffer), /version 2/)
})
