// webPreload: host folders an app reads at device paths (`/sdcard/...`, `/nand/...`).
//
//   "gea": {
//     "targets": {
//       "web": {
//         "preload": [
//           { "source": "books", "target": "/sdcard/books" },
//           { "source": "../orig", "target": "/nand/lale/DATA", "exclude": ["0GFL.CKD"] }
//         ]
//       }
//     }
//   }
//
// The older top-level spelling `gea.webPreload` (same entries) is still read;
// both lists are used when both are present.
//
// `source` is relative to the app directory and may leave it; `target` is the
// absolute device path the app opens. `exclude` lists patterns, matched against
// the path relative to `source` and against the bare file name; `*` matches
// within one path segment, `**` across segments. Dot files are never served.
//
// WASM simulator: by default every entry is packed into the module's
// `module.data` at link time (emcc --preload-file, `exclude` applied), so the
// built module carries its files wherever it is hosted, a static site included.
// An entry with `"pack": false` is not packed: the `gea simulate` dev server
// serves it from `source` and simulator/src/app-loader.ts writes it into
// Emscripten's FS in preRun, so data edits need only a reload, not a relink.
//
// The DOM targets serve these at their device paths over HTTP (dev-web.mjs,
// build-dom-web.mjs); `pack` does not apply there.

import fs from 'node:fs'
import path from 'node:path'

function globToRegExp(pattern) {
  let source = ''
  for (let i = 0; i < pattern.length; i++) {
    const ch = pattern[i]
    if (ch === '*') {
      if (pattern[i + 1] === '*') {
        source += '.*'
        i++
        if (pattern[i + 1] === '/') i++
      } else {
        source += '[^/]*'
      }
    } else if (ch === '?') {
      source += '[^/]'
    } else {
      source += ch.replace(/[.+^${}()|[\]\\]/g, '\\$&')
    }
  }
  return new RegExp(`^${source}/?$`)
}

/** Normalized mounts: `{ dir, target, exclude }`, absolute dir, target without trailing slash. */
export function webPreloadEntries(manifest) {
  const web = manifest?.targets?.web
  return [
    ...(web && typeof web === 'object' && Array.isArray(web.preload) ? web.preload : []),
    ...(Array.isArray(manifest?.webPreload) ? manifest.webPreload : [])
  ]
}

export function readWebPreload(manifest, appDir) {
  const list = webPreloadEntries(manifest)
  const mounts = []
  for (const item of list) {
    const source = String(item?.source || '').trim()
    const rawTarget = String(item?.target || '').trim()
    if (!source || !rawTarget) continue
    const dir = path.resolve(appDir, source)
    if (!fs.existsSync(dir)) {
      console.warn(`[gea] webPreload source not found, skipped: ${dir}`)
      continue
    }
    const target = `/${rawTarget.replace(/^\/+/, '').replace(/\/+$/, '')}`
    const exclude = (Array.isArray(item.exclude) ? item.exclude : [])
      .map((pattern) => String(pattern).trim().replace(/^\.?\/+/, ''))
      .filter(Boolean)
      .map(globToRegExp)
    mounts.push({ dir, target, exclude, pack: item.pack !== false })
  }
  return mounts
}

// emcc --preload-file takes `<host>@<device>`; a literal `@` is written `@@`.
const emccPath = (value) => value.replace(/@/g, '@@')

/**
 * The emcc `--preload-file` operands for the packed entries. A mount without
 * excludes is one directory operand; one with excludes lists its files, since
 * emcc's own --exclude-file is global and matches whole host paths.
 */
export function webPreloadPackArgs(mounts) {
  const args = []
  for (const mount of mounts.filter((m) => m.pack)) {
    if (!mount.exclude.length || fs.statSync(mount.dir).isFile()) {
      args.push(`${emccPath(mount.dir)}@${emccPath(mount.target)}`)
      continue
    }
    for (const file of webPreloadFiles([mount])) args.push(`${emccPath(file.file)}@${emccPath(file.path)}`)
  }
  return args
}

/** `rel` is the posix path relative to the mount's source. */
export function isWebPreloadExcluded(mount, rel) {
  if (!mount.exclude?.length) return false
  const name = rel.slice(rel.lastIndexOf('/') + 1)
  return mount.exclude.some((re) => re.test(rel) || re.test(name))
}

/** Every served file: `{ path, file, size }`, `path` being the device path. */
export function webPreloadFiles(mounts) {
  const files = []
  const walk = (mount, dir, rel) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.name.startsWith('.')) continue
      const childRel = rel ? `${rel}/${entry.name}` : entry.name
      if (isWebPreloadExcluded(mount, childRel)) continue
      const abs = path.join(dir, entry.name)
      const stat = fs.statSync(abs, { throwIfNoEntry: false })
      if (!stat) continue
      if (stat.isDirectory()) walk(mount, abs, childRel)
      else if (stat.isFile()) files.push({ path: `${mount.target}/${childRel}`, file: abs, size: stat.size })
    }
  }
  for (const mount of mounts) {
    if (fs.statSync(mount.dir).isFile()) {
      files.push({ path: mount.target, file: mount.dir, size: fs.statSync(mount.dir).size })
    } else {
      walk(mount, mount.dir, '')
    }
  }
  return files
}

/** The host file behind a device path, or null when it is not served. */
export function resolveWebPreloadFile(mounts, devicePath) {
  for (const mount of mounts) {
    if (devicePath !== mount.target && !devicePath.startsWith(`${mount.target}/`)) continue
    const rel = devicePath.slice(mount.target.length).replace(/^\/+/, '')
    if (rel.split('/').some((part) => part.startsWith('.'))) continue
    if (rel && isWebPreloadExcluded(mount, rel)) continue
    const file = rel ? path.resolve(mount.dir, rel) : mount.dir
    if (file !== mount.dir && !file.startsWith(mount.dir + path.sep)) continue
    const stat = fs.statSync(file, { throwIfNoEntry: false })
    if (stat?.isFile()) return { file, size: stat.size }
  }
  return null
}

/** Stream a file, honouring a single `bytes=a-b` Range. */
export function sendWebPreloadFile(req, res, { file, size }) {
  const range = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range || '')
  res.setHeader('Content-Type', 'application/octet-stream')
  res.setHeader('Accept-Ranges', 'bytes')
  res.setHeader('Cache-Control', 'no-cache')
  if (range) {
    const start = Number(range[1])
    const end = Math.min(range[2] === '' ? size - 1 : Number(range[2]), size - 1)
    res.statusCode = 206
    res.setHeader('Content-Range', `bytes ${start}-${end}/${size}`)
    res.setHeader('Content-Length', String(Math.max(0, end - start + 1)))
    if (req.method === 'HEAD') return res.end()
    fs.createReadStream(file, { start, end }).pipe(res)
  } else {
    res.statusCode = 200
    res.setHeader('Content-Length', String(size))
    if (req.method === 'HEAD') return res.end()
    fs.createReadStream(file).pipe(res)
  }
}

// `node web-preload.mjs pack-args <app dir>`: one --preload-file operand per
// line, for build-web.sh.
if (process.argv[1] && path.resolve(process.argv[1]) === new URL(import.meta.url).pathname && process.argv[2] === 'pack-args') {
  const appDir = path.resolve(process.argv[3] || '.')
  const manifest = JSON.parse(fs.readFileSync(path.join(appDir, 'package.json'), 'utf8')).gea
  for (const arg of webPreloadPackArgs(readWebPreload(manifest, appDir))) console.log(arg)
}

export const WASM_PRELOAD_PREFIX = '/__gea/preload/'

/**
 * Vite plugin for the WASM simulator. `apps` maps an app id to its mounts.
 *
 *   GET /__gea/preload/<app>.json        -> { files: [{ path, size }] }
 *   GET /__gea/preload/<app>/<device path> -> the file
 *
 * Only `pack: false` entries are served; packed ones are already in module.data.
 * An app without such mounts answers an empty list, so the page never has to guess.
 */
export function webPreloadVitePlugin(appMounts) {
  const apps = Object.fromEntries(Object.entries(appMounts).map(([id, mounts]) => [id, mounts.filter((m) => !m.pack)]))
  const middleware = (req, res, next) => {
    const url = decodeURIComponent((req.url || '/').split('?')[0])
    if (!url.startsWith(WASM_PRELOAD_PREFIX) || (req.method !== 'GET' && req.method !== 'HEAD')) return next()
    const rest = url.slice(WASM_PRELOAD_PREFIX.length)
    const manifest = /^([^/]+)\.json$/.exec(rest)
    if (manifest) {
      const mounts = apps[manifest[1]] || []
      res.statusCode = 200
      res.setHeader('Content-Type', 'application/json')
      res.setHeader('Cache-Control', 'no-cache')
      res.end(JSON.stringify({ files: webPreloadFiles(mounts).map(({ path: p, size }) => ({ path: p, size })) }))
      return
    }
    const slash = rest.indexOf('/')
    const appId = slash < 0 ? rest : rest.slice(0, slash)
    const found = slash < 0 ? null : resolveWebPreloadFile(apps[appId] || [], rest.slice(slash))
    if (!found) {
      res.statusCode = 404
      res.end()
      return
    }
    sendWebPreloadFile(req, res, found)
  }
  return {
    name: 'gea-web-preload',
    configureServer(server) {
      server.middlewares.use(middleware)
    },
    configurePreviewServer(server) {
      server.middlewares.use(middleware)
    }
  }
}
