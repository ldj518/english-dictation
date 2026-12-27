/**
 * 构建后生成 dist/sw.js。
 *
 * 为什么不在 public/ 里放一个写死的 sw.js：
 *   预缓存清单必须包含本次构建的哈希文件名（index-XXXX.js），
 *   手写就只能靠人肉维护，发一次版忘一次，离线就等于没做。
 *   版本号用「预缓存文件内容 + 动态导航页（paper/*.html）+ SW 模板」一起算，
 *   任何一样内容变了 VERSION 就变，旧的 shell 缓存自动清掉。
 *   不能再只看文件名：SPA 主包没变、只改 daily.html 或后端时，旧 SW 会因为
 *   版本号不变而继续把旧的练习纸留在 shell 缓存里（2026-12-27 实测踩过）。
 *
 * 用法：vite build 之后自动跑（见 package.json 的 build 脚本）。
 */
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'

const ROOT = path.resolve(import.meta.dirname, '..')
const DIST = path.join(ROOT, 'dist')

if (!fs.existsSync(DIST)) {
  console.error('[gen-sw] dist 不存在，先跑 vite build')
  process.exit(1)
}



/**
 * 只预缓存本次构建真正被 index.html 引用的资源。
 *
 * 为什么不能直接扫 dist/assets：项目的 vite 配置是 emptyOutDir:false
 * （音频是独立产物，怕被清掉），所以 assets 目录里堆着历次构建的旧包——
 * 实测 57 个文件里只有 3 个是这次的。全塞进预缓存的话，install 时会去
 * 拉 50 多个已经 404 的文件，每个都是一趟跨境请求，等于把「离线加速」
 * 做成了「首装更慢」。
 */
const html = fs.readFileSync(path.join(DIST, 'index.html'), 'utf8')
const assets = [...new Set(
  [...html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)].map(m => m[1])
)].filter(p => fs.existsSync(path.join(DIST, p.replace(/^\//, ''))))

if (!assets.length) console.warn('[gen-sw] index.html 里没找到 /assets/ 引用，只预缓存壳')

// 图标：manifest 里列的抓不到，按目录扫
const iconsDir = path.join(DIST, 'icons')
const icons = fs.existsSync(iconsDir)
  ? fs.readdirSync(iconsDir).filter(f => /\.(png|svg|ico)$/i.test(f)).map(f => '/icons/' + f)
  : []

// 壳：'/' 与 '/index.html' 是同一份内容，两个都预缓存，导航回落时不用猜
const precache = ['/', '/index.html', '/manifest.json', ...icons, ...assets]

const tpl = fs.readFileSync(path.join(ROOT, 'scripts', 'sw-template.js'), 'utf8')

// 页面导航也会被 networkFirst 写进 shell 缓存；它们不在 precache 里，但改版必须让版本号变
const runtimePages = ['paper/daily.html', 'paper/u6.html']
  .filter(rel => fs.existsSync(path.join(DIST, rel)))

/*
 * 内容指纹：不能只哈希路径清单。发一次只改 daily.html（或只换 index 的哈希文件名以外的文件）时，
 * 清单不变 → VERSION 不变 → 旧 SW 不清缓存，弱网超过 3.5 秒还会回退到旧练习纸。
 */
const fingerprint = crypto.createHash('sha256')
for (const u of [...precache].sort()) {
  const rel = u === '/' ? 'index.html' : u.replace(/^\//, '')
  const file = path.join(DIST, rel)
  fingerprint.update(`precache\0${u}\0`)
  if (fs.existsSync(file)) fingerprint.update(fs.readFileSync(file))
  fingerprint.update('\0')
}
for (const rel of runtimePages) {
  fingerprint.update(`page\0${rel}\0`)
  fingerprint.update(fs.readFileSync(path.join(DIST, rel)))
  fingerprint.update('\0')
}
fingerprint.update('template\0')
fingerprint.update(tpl)
fingerprint.update('\0')
const VERSION = fingerprint.digest('hex').slice(0, 10)

const out = tpl
  .replace("'__VERSION__'", JSON.stringify(VERSION))
  .replace('__PRECACHE__', JSON.stringify(precache, null, 2))

fs.writeFileSync(path.join(DIST, 'sw.js'), out)
console.log(`[gen-sw] dist/sw.js 版本 ${VERSION}，预缓存 ${precache.length} 个文件`)
