import { spawn, type ChildProcess } from 'node:child_process'
import { closeSync, mkdirSync, openSync, readFileSync, rmSync } from 'node:fs'
import net from 'node:net'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

/**
 * One demo server per spec file and project, each with its own port and a
 * fresh data directory, so specs never see each other's data (and a second
 * run starts from the same state as the first).
 *
 *   ORBIT_BIN     the binary (default ../bin/orbit, built by `make build`)
 *   E2E_DATA_DIR  root for the per-server data directories (default web/.e2e/data)
 *   E2E_CLOCK     optional RFC 3339 time: freezes the server clock (and the
 *                 browser's, see fixtures.ts). Specs pass with or without it.
 *
 * Specs seed their own data, so servers start with only the demo user
 * (`--seed none`); the screenshot tour asks for the demo's sample data.
 */

/** What `orbit demo --seed` puts in a new server: nothing but the demo user, or the rich sample data. */
export type DemoSeed = 'none' | 'rich'

const here = path.dirname(fileURLToPath(import.meta.url))
export const BIN = process.env.ORBIT_BIN ?? path.join(here, '..', '..', 'bin', 'orbit')
const DATA_ROOT = process.env.E2E_DATA_DIR ?? path.join(here, '..', '.e2e', 'data')
export const CLOCK = process.env.E2E_CLOCK || undefined

export interface OrbitServer {
  url: string
  dataDir: string
  stop: () => Promise<void>
}

const running = new Set<ChildProcess>()
// A worker that dies without tearing down its fixtures must not leave servers behind.
process.on('exit', () => {
  for (const c of running) c.kill('SIGKILL')
})

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const s = net.createServer()
    s.unref()
    s.on('error', reject)
    s.listen(0, '127.0.0.1', () => {
      const port = (s.address() as net.AddressInfo).port
      s.close(() => resolve(port))
    })
  })
}

async function ready(url: string, child: ChildProcess, logFile: string): Promise<void> {
  const deadline = Date.now() + 20_000
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`orbit demo exited with ${child.exitCode}:\n${tail(logFile)}`)
    try {
      const r = await fetch(`${url}/readyz`)
      if (r.ok) return
    } catch {
      // not listening yet
    }
    await new Promise((r) => setTimeout(r, 50))
  }
  throw new Error(`orbit demo did not become ready at ${url}:\n${tail(logFile)}`)
}

function tail(file: string): string {
  try {
    return readFileSync(file, 'utf8').split('\n').slice(-20).join('\n')
  } catch {
    return ''
  }
}

/** startServer starts `orbit demo` on a free port with a fresh data directory named after `name`. */
export async function startServer(name: string, seed: DemoSeed = 'none', oauth = false): Promise<OrbitServer> {
  const dataDir = path.join(DATA_ROOT, name)
  rmSync(dataDir, { recursive: true, force: true })
  mkdirSync(dataDir, { recursive: true })
  const logFile = path.join(dataDir, 'server.log')
  let lastErr: unknown
  // The port is free when picked but could be taken before the server binds it; try again then.
  for (let attempt = 0; attempt < 3; attempt++) {
    const port = await freePort()
    const url = `http://127.0.0.1:${port}`
    const args = ['demo', '--listen', `127.0.0.1:${port}`, '--data-dir', dataDir, '--seed', seed]
    if (CLOCK) args.push('--clock', CLOCK)
    if (oauth) args.push('--oauth')
    const fd = openSync(logFile, 'a')
    const child = spawn(BIN, args, { stdio: ['ignore', fd, fd] })
    closeSync(fd)
    running.add(child)
    child.on('exit', () => running.delete(child))
    try {
      await ready(url, child, logFile)
    } catch (e) {
      lastErr = e
      child.kill('SIGKILL')
      continue
    }
    const stop = () =>
      new Promise<void>((resolve) => {
        if (child.exitCode !== null || child.signalCode !== null) return resolve()
        const t = setTimeout(() => child.kill('SIGKILL'), 5_000)
        child.once('exit', () => {
          clearTimeout(t)
          resolve()
        })
        child.kill('SIGTERM')
      })
    return { url, dataDir, stop }
  }
  throw lastErr
}
