type WasmModule = {
  HEAPU8: Uint8Array
  ccall: (ident: string, returnType: string | null, argTypes: string[], args: unknown[]) => number
}

type WasmModuleOptions = {
  locateFile?: (path: string, scriptDirectory: string) => string
  preRun?: Array<(module: EmscriptenFsModule) => void>
}

// The Emscripten runtime methods FORCE_FILESYSTEM exports on the module.
type EmscriptenFsModule = {
  FS_createPath: (parent: string, path: string, canRead?: boolean, canWrite?: boolean) => string
  FS_createDataFile: (
    parent: string,
    name: string,
    data: Uint8Array,
    canRead?: boolean,
    canWrite?: boolean,
    canOwn?: boolean
  ) => void
  addRunDependency: (id: string) => void
  removeRunDependency: (id: string) => void
}

export type PreloadFile = { path: string; size: number }

// __GEA_WEB_DIST_FS_ROOT__ is declared once, in src/vite-env.d.ts, beside the
// other compile-time constants simulator/vite.config.ts defines.

type WasmModuleFactory = (options?: WasmModuleOptions) => Promise<WasmModule>
type WasmModuleNamespace = { default: WasmModuleFactory }

const wasmModuleLoaders = import.meta.glob('../../targets/web/dist/*/module.js') as Record<
  string,
  () => Promise<WasmModuleNamespace>
>

let activeAppScript: HTMLScriptElement | null = null

export function getModuleImportKey(appId: string): string {
  return `../../targets/web/dist/${appId}/module.js`
}

export function getModuleDevImportUrl(appId: string): string {
  const root = typeof __GEA_WEB_DIST_FS_ROOT__ === 'string' ? __GEA_WEB_DIST_FS_ROOT__.replace(/\/$/, '') : ''
  return root ? `/@fs/${root}/${appId}/module.js` : getModuleImportKey(appId)
}

export function getAppScriptUrl(appId: string, cacheBust: string): string {
  return `/apps/${appId}/app.js?v=${cacheBust}`
}

export function getModuleWasmUrl(appId: string, cacheBust?: string): string {
  const suffix = cacheBust ? `?v=${cacheBust}` : ''
  return `/apps/${appId}/module.wasm${suffix}`
}

export function getModuleAssetUrl(appId: string, path: string, cacheBust?: string): string {
  const suffix = cacheBust ? `?v=${cacheBust}` : ''
  return `/apps/${appId}/${path}${suffix}`
}

// gea.webPreload: host folders the app reads at device paths (/sdcard, /nand).
// The dev server lists them at /__gea/preload/<app>.json and serves each file
// at /__gea/preload/<app><device path> (targets/web/web-preload.mjs).
export function getPreloadManifestUrl(appId: string): string {
  return `/__gea/preload/${encodeURIComponent(appId)}.json`
}

export function getPreloadFileUrl(appId: string, devicePath: string): string {
  return `/__gea/preload/${encodeURIComponent(appId)}${devicePath.split('/').map(encodeURIComponent).join('/')}`
}

async function fetchPreloadList(appId: string): Promise<PreloadFile[]> {
  try {
    const response = await fetch(getPreloadManifestUrl(appId), { cache: 'no-store' })
    if (!response.ok) return []
    const body = (await response.json()) as { files?: PreloadFile[] }
    return Array.isArray(body.files) ? body.files : []
  } catch {
    // A server without the preload endpoint (a static build) has no files to give.
    return []
  }
}

async function fetchPreloadFiles(appId: string, files: PreloadFile[]) {
  const out: Array<{ path: string; data: Uint8Array }> = []
  let next = 0
  const worker = async () => {
    while (next < files.length) {
      const file = files[next++]
      const response = await fetch(getPreloadFileUrl(appId, file.path), { cache: 'no-store' })
      if (!response.ok) throw new Error(`webPreload: ${file.path} answered ${response.status}`)
      out.push({ path: file.path, data: new Uint8Array(await response.arrayBuffer()) })
    }
  }
  await Promise.all(Array.from({ length: Math.min(6, files.length) }, worker))
  return out
}

export function writePreloadFiles(module: EmscriptenFsModule, files: Array<{ path: string; data: Uint8Array }>) {
  for (const { path, data } of files) {
    const slash = path.lastIndexOf('/')
    const dir = path.slice(0, slash) || '/'
    if (dir !== '/') module.FS_createPath('/', dir.slice(1), true, true)
    // Writable, like the board's storage: apps save next to their data.
    module.FS_createDataFile(dir, path.slice(slash + 1), data, true, true, true)
  }
}

// The fetches start before the module is instantiated, so they overlap the wasm
// compile; preRun holds main back until every file is in the FS.
function preloadPreRun(appId: string): (module: EmscriptenFsModule) => void {
  const loaded = fetchPreloadList(appId).then((list) => fetchPreloadFiles(appId, list))
  return (module) => {
    const dependency = `gea-web-preload:${appId}`
    module.addRunDependency(dependency)
    loaded.then(
      (files) => {
        writePreloadFiles(module, files)
        if (files.length > 0) console.info(`[gea] webPreload: ${files.length} file(s) written for ${appId}`)
        module.removeRunDependency(dependency)
      },
      (error) => {
        console.error(`[gea] webPreload failed for ${appId}:`, error)
        module.removeRunDependency(dependency)
      }
    )
  }
}

export async function loadModule(appId: string): Promise<WasmModule> {
  const importKey = getModuleImportKey(appId)
  const cacheBust = String(Date.now())
  let moduleNamespace: WasmModuleNamespace | null = null

  if (import.meta.env.DEV) {
    try {
      moduleNamespace = (await import(/* @vite-ignore */ `${getModuleDevImportUrl(appId)}?v=${cacheBust}`)) as WasmModuleNamespace
    } catch {
      moduleNamespace = null
    }
  }

  const moduleLoader = wasmModuleLoaders[importKey]
  if (!moduleNamespace && moduleLoader) {
    moduleNamespace = await moduleLoader()
  }

  if (!moduleNamespace) {
    throw new Error(`Missing built WASM module for app "${appId}". Run ./targets/web/build-web.sh ${appId}.`)
  }

  const moduleFactory = moduleNamespace.default
  return moduleFactory({
    preRun: [preloadPreRun(appId)],
    locateFile(path) {
      const version = import.meta.env.DEV ? cacheBust : undefined
      return path === 'module.wasm' ? getModuleWasmUrl(appId, version) : getModuleAssetUrl(appId, path, version)
    }
  })
}

export async function loadAppScript(appId: string, cacheBust: string): Promise<void> {
  const nextScript = document.createElement('script')
  nextScript.type = 'module'
  nextScript.src = getAppScriptUrl(appId, cacheBust)

  await new Promise<void>((resolve, reject) => {
    nextScript.onload = () => {
      activeAppScript?.remove()
      activeAppScript = nextScript
      resolve()
    }

    nextScript.onerror = () => {
      nextScript.remove()
      reject(new Error(`Failed to load app bundle for "${appId}".`))
    }

    document.head.append(nextScript)
  })
}
