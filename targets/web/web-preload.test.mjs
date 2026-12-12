// node targets/web/web-preload.test.mjs
import assert from 'node:assert/strict'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { readWebPreload, resolveWebPreloadFile, webPreloadFiles, webPreloadPackArgs, webPreloadVitePlugin } from './web-preload.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
// This directory itself is the fixture: its files are known and stable.
const mounts = readWebPreload(
  {
    targets: { web: { preload: [{ source: '.', target: '/nand/web/', exclude: ['*.sh', 'include/**', 'main'] }] } },
    webPreload: [{ source: 'missing-dir', target: '/x' }]
  },
  here
)
assert.equal(mounts.length, 1, 'a missing source is skipped')
assert.equal(mounts[0].target, '/nand/web')

const files = webPreloadFiles(mounts).map((f) => f.path)
assert.ok(files.includes('/nand/web/web-preload.mjs'))
assert.ok(!files.some((f) => f.endsWith('.sh')), 'name glob excludes')
assert.ok(!files.some((f) => f.startsWith('/nand/web/include/')), '** excludes a subtree')
assert.ok(!files.some((f) => f.startsWith('/nand/web/main/')), 'a bare name excludes a directory')

assert.equal(resolveWebPreloadFile(mounts, '/nand/web/web-preload.mjs')?.file, path.join(here, 'web-preload.mjs'))
assert.equal(resolveWebPreloadFile(mounts, '/nand/web/build-web.sh'), null, 'excluded files are not served')
assert.equal(resolveWebPreloadFile(mounts, '/nand/web/../web/web-preload.mjs'), null, 'no traversal')
assert.equal(resolveWebPreloadFile(mounts, '/nand/other/web-preload.mjs'), null)
// Packing is the default; excludes become per-file operands.
assert.equal(mounts[0].pack, true)
const packed = webPreloadPackArgs(mounts)
assert.ok(packed.includes(`${path.join(here, 'web-preload.mjs')}@/nand/web/web-preload.mjs`))
assert.ok(!packed.some((arg) => arg.includes('.sh@')), 'excluded files are not packed')
const whole = readWebPreload({ targets: { web: { preload: [{ source: 'include', target: '/sdcard/inc' }] } } }, here)
assert.deepEqual(webPreloadPackArgs(whole), [`${path.join(here, 'include')}@/sdcard/inc`], 'no excludes: one directory operand')
const served = readWebPreload({ targets: { web: { preload: [{ source: 'include', target: '/sdcard/inc', pack: false }] } } }, here)
assert.deepEqual(webPreloadPackArgs(served), [], 'pack: false is not packed')
// The dev server lists only what was not packed.
const listing = (appMounts, appId) => {
  let handler
  webPreloadVitePlugin(appMounts).configureServer({ middlewares: { use: (fn) => (handler = fn) } })
  let body = ''
  handler({ url: `/__gea/preload/${appId}.json`, method: 'GET', headers: {} }, { setHeader() {}, end: (b) => (body = b) }, () => {})
  return JSON.parse(body).files.map((f) => f.path)
}
assert.deepEqual(listing({ a: whole }, 'a'), [], 'packed mounts are not served')
assert.ok(listing({ a: served }, 'a').length > 0, 'pack: false mounts are served')
console.log('web-preload: ok')
