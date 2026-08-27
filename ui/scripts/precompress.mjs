#!/usr/bin/env node
/**
 * Generate .gz and .br siblings for compressible build outputs, so the API's
 * SpaHandler (api/routes/spa.go) can serve pre-compressed responses.
 *
 * Usage: node scripts/precompress.mjs [dist]
 */
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { promisify } from 'node:util'
import zlib from 'node:zlib'

const gzip = promisify(zlib.gzip)
const brotli = promisify(zlib.brotliCompress)

const COMPRESSIBLE = new Set([
  '.js',
  '.mjs',
  '.css',
  '.html',
  '.svg',
  '.json',
  '.txt',
  '.xml',
  '.map',
  '.webmanifest',
])

// Files smaller than this gain nothing from a compressed sibling
const MIN_SIZE = 1024

async function* walk(dir) {
  for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      yield* walk(fullPath)
    } else if (entry.isFile()) {
      yield fullPath
    }
  }
}

async function compressFile(filePath) {
  const contents = await fs.readFile(filePath)
  if (contents.length < MIN_SIZE) return null

  const [gz, br] = await Promise.all([
    gzip(contents, { level: zlib.constants.Z_BEST_COMPRESSION }),
    brotli(contents, {
      params: {
        [zlib.constants.BROTLI_PARAM_QUALITY]: zlib.constants.BROTLI_MAX_QUALITY,
        [zlib.constants.BROTLI_PARAM_SIZE_HINT]: contents.length,
      },
    }),
  ])

  await Promise.all([
    fs.writeFile(`${filePath}.gz`, gz),
    fs.writeFile(`${filePath}.br`, br),
  ])

  return { file: filePath, original: contents.length, gz: gz.length, br: br.length }
}

async function main() {
  const dist = path.resolve(process.argv[2] || 'dist')

  const jobs = []
  for await (const filePath of walk(dist)) {
    const ext = path.extname(filePath).toLowerCase()
    if (!COMPRESSIBLE.has(ext)) continue
    jobs.push(compressFile(filePath))
  }

  const results = (await Promise.all(jobs)).filter(Boolean)
  const totals = results.reduce(
    (acc, r) => ({
      original: acc.original + r.original,
      gz: acc.gz + r.gz,
      br: acc.br + r.br,
    }),
    { original: 0, gz: 0, br: 0 }
  )

  const kib = n => `${(n / 1024).toFixed(1)} KiB`
  console.log(
    `precompress: ${results.length} files, ${kib(totals.original)} -> ${kib(
      totals.gz
    )} gzip / ${kib(totals.br)} brotli`
  )
}

main().catch(err => {
  console.error('precompress failed:', err)
  process.exit(1)
})
