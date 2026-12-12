import { describe, expect, it } from 'vitest'
import {
  getAppScriptUrl,
  getModuleAssetUrl,
  getModuleDevImportUrl,
  getModuleImportKey,
  getModuleWasmUrl,
  getPreloadFileUrl,
  getPreloadManifestUrl,
  writePreloadFiles
} from './app-loader'

describe('app loader paths', () => {
  it('loads wasm modules from the web build output instead of public assets', () => {
    expect(getModuleImportKey('static-card')).toBe('../../targets/web/dist/static-card/module.js')
  })

  it('can address freshly built modules outside the stale glob map in dev', () => {
    expect(getModuleDevImportUrl('static-card')).toMatch(/static-card\/module\.js$/)
  })

  it('keeps the thin app bundle in public assets', () => {
    expect(getAppScriptUrl('static-card', '123')).toBe('/apps/static-card/app.js?v=123')
  })

  it('loads the wasm binary from the simulator public assets', () => {
    expect(getModuleWasmUrl('static-card')).toBe('/apps/static-card/module.wasm')
  })

  it('addresses module side files in the app public assets', () => {
    expect(getModuleAssetUrl('static-card', 'module.aw.js')).toBe('/apps/static-card/module.aw.js')
    expect(getModuleAssetUrl('static-card', 'module.aw.js', '123')).toBe('/apps/static-card/module.aw.js?v=123')
  })

  it('reads webPreload files from the dev server at their device paths', () => {
    expect(getPreloadManifestUrl('lale')).toBe('/__gea/preload/lale.json')
    expect(getPreloadFileUrl('lale', '/nand/lale/DATA/3D.CKD')).toBe('/__gea/preload/lale/nand/lale/DATA/3D.CKD')
    expect(getPreloadFileUrl('e-reader', '/sdcard/books/a b.epub')).toBe('/__gea/preload/e-reader/sdcard/books/a%20b.epub')
  })

  it('writes webPreload files into the module FS, creating their directories', () => {
    const calls: unknown[][] = []
    const module = {
      FS_createPath: (...args: unknown[]) => (calls.push(['path', ...args]), ''),
      FS_createDataFile: (...args: unknown[]) => void calls.push(['file', ...args]),
      addRunDependency: () => {},
      removeRunDependency: () => {}
    }
    const data = new Uint8Array([1, 2])
    writePreloadFiles(module, [{ path: '/nand/lale/DATA/SES.CFG', data }])
    expect(calls).toEqual([
      ['path', '/', 'nand/lale/DATA', true, true],
      ['file', '/nand/lale/DATA', 'SES.CFG', data, true, true, true]
    ])
  })

  it('can cache-bust the wasm binary for local rebuilds', () => {
    expect(getModuleWasmUrl('static-card', '123')).toBe('/apps/static-card/module.wasm?v=123')
  })
})
