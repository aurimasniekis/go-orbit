// Starts a fresh demo instance by hand (for poking at the UI or taking
// screenshots); the Playwright suite starts its own per spec file (server.ts).
// The data directory is recreated on every run. ORBIT_BIN points at a built
// binary (default ../bin/orbit, built by `make build`); E2E_CLOCK optionally
// freezes the server clock.
import { spawn } from 'node:child_process'
import { mkdirSync, rmSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const here = path.dirname(fileURLToPath(import.meta.url))
const dataDir = process.env.E2E_DATA_DIR ?? path.join(here, '..', '.e2e', 'manual')
rmSync(dataDir, { recursive: true, force: true })
mkdirSync(dataDir, { recursive: true })
const bin = process.env.ORBIT_BIN ?? path.join(here, '..', '..', 'bin', 'orbit')
const port = process.env.E2E_PORT ?? '18190'
const args = ['demo', '--listen', `127.0.0.1:${port}`, '--data-dir', dataDir]
if (process.env.E2E_CLOCK) args.push('--clock', process.env.E2E_CLOCK)
const child = spawn(bin, args, { stdio: 'inherit' })
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => child.kill(sig))
child.on('exit', (code) => process.exit(code ?? 0))
