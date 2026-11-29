import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { randomBytes, randomUUID } from 'node:crypto'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createServer as tcpServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import { createServer } from 'vite'
import { verifyScenario } from './verification-scenario.mjs'

const frontend = fileURLToPath(new URL('../', import.meta.url))
const backend = resolve(frontend, '../backend')
const windows = process.platform === 'win32'
const loopback = '127.0.0.1'
const controller = new AbortController()
const { signal } = controller
const id = randomUUID()
const containerIds = []
const entries = []
let phase = 'Setup'
let dockerContext
let workDir
let evidenceDir
let apiProcess
let vite
let browser

function observe(data) {
  const entry = { phase, ...data }
  entries.push(entry)
  console.log(JSON.stringify(entry))
}

async function step(name, action) {
  signal.throwIfAborted()
  phase = name
  try {
    const value = await action()
    signal.throwIfAborted()
    observe({ result: 'passed' })
    return value
  } catch (error) {
    const diagnostic = error.message.match(/net::ERR_[A-Z_]+|strict mode violation/)?.[0]
    observe({ result: 'failed', type: error.name, diagnostic })
    throw error
  }
}

function docker(...args) {
  return execFileSync('docker', dockerContext ? ['--context', dockerContext, ...args] : args, {
    encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 180_000, windowsHide: true,
  }).trim()
}

async function waitFor(probe, timeout = 60_000) {
  const end = Date.now() + timeout
  while (Date.now() < end) {
    signal.throwIfAborted()
    if (await probe()) return
    await delay(250, undefined, { signal })
  }
  throw new Error('Readiness timed out')
}

async function service(name, image, port, options, command, ready) {
  const container = docker('run', '--detach', '--rm', '--name', `askverify-${id}-${name}`,
    '--publish', `${loopback}::${port}`, ...options, image, ...command)
  if (!/^[a-f0-9]{64}$/.test(container)) throw new Error('Docker did not return a container ID')
  containerIds.push(container)
  await waitFor(() => {
    try { return ready(container) } catch { return false }
  })
  const binding = docker('port', container, `${port}/tcp`).match(/^127\.0\.0\.1:(\d+)$/)
  if (!binding) throw new Error('Expected a loopback-only Docker port')
  observe({ service: name, image })
  return { container, port: Number(binding[1]) }
}

function freePort() {
  return new Promise((res, reject) => {
    const socket = tcpServer().once('error', reject)
    socket.listen(0, loopback, () => {
      const { port } = socket.address()
      socket.close(error => error ? reject(error) : res(port))
    })
  })
}

function appEnv() {
  const systemKeys = /^(path|systemroot|windir|systemdrive|temp|tmp|tmpdir|lang|lc_all)$/i
  return Object.fromEntries(Object.entries(process.env).filter(([key]) => systemKeys.test(key)))
}

function launchBackend({ jar, port, db, dbPassword, redis, web }) {
  const java = process.env.JAVA_HOME
    ? resolve(process.env.JAVA_HOME, 'bin', windows ? 'java.exe' : 'java')
    : 'java'
  apiProcess = spawn(java, ['-jar', jar,
    '--spring.config.location=classpath:/application.yaml',
    '--spring.profiles.active=dev',
    `--server.address=${loopback}`, `--server.port=${port}`,
    `--spring.datasource.url=jdbc:postgresql://${loopback}:${db.port}/askverify`,
    '--spring.datasource.username=askverify',
    '--spring.jpa.hibernate.ddl-auto=create-drop', '--spring.jpa.show-sql=false',
    `--spring.data.redis.host=${loopback}`, `--spring.data.redis.port=${redis.port}`,
    `--app.auth.allowed-origins=${web}`, '--app.auth.cookie-secure=false',
    '--app.file-storage.post-upload-dir=uploads', '--logging.level.root=INFO',
  ], {
    cwd: workDir,
    env: { ...appEnv(), SPRING_DATASOURCE_PASSWORD: dbPassword,
      JWT_SECRET: randomBytes(48).toString('base64url'), AUTH_CSRF_SECRET: randomBytes(32).toString('hex') },
    stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
  })
  let failed = false
  let bound = false
  apiProcess.once('error', () => { failed = true })
  for (const stream of [apiProcess.stdout, apiProcess.stderr]) {
    createInterface({ input: stream }).on('line', line => {
      if (line.includes(`Tomcat started on port ${port} `)) bound = true
      const cause = line.match(/^Caused by: ([\w.$]+(?:Exception|Error)):/)?.[1]
      if (cause) observe({ service: 'Spring Boot', cause })
    })
  }
  return () => {
    if (failed || apiProcess.exitCode !== null) throw new Error('Spring Boot stopped during startup')
    return bound
  }
}

async function closeBackend() {
  if (!apiProcess?.pid || apiProcess.exitCode !== null || apiProcess.signalCode !== null) return
  const closed = new Promise(res => apiProcess.once('close', res))
  apiProcess.kill()
  const timeout = new AbortController()
  try {
    if (await Promise.race([closed.then(() => false), delay(5000, true, { signal: timeout.signal })])) {
      apiProcess.kill('SIGKILL')
      if (await Promise.race([closed.then(() => false), delay(5000, true, { signal: timeout.signal })])) {
        throw new Error('Spring Boot did not stop')
      }
    }
  } finally {
    timeout.abort()
  }
}

for (const name of ['SIGINT', 'SIGTERM']) process.on(name, () => controller.abort())

try {
  evidenceDir = await mkdtemp(join(tmpdir(), 'askteacher-evidence-'))
  workDir = await mkdtemp(join(tmpdir(), 'askteacher-runtime-'))
  console.log(`Evidence directory: ${evidenceDir}`)

  const jar = await step('Local Docker and backend build', () => {
    const context = docker('context', 'show')
    const endpoint = docker('context', 'inspect', context, '--format', '{{.Endpoints.docker.Host}}')
    if (!/^unix:\/\/\/|^npipe:\/\/\/\//.test(endpoint)) throw new Error('A local Docker context is required')
    dockerContext = context
    docker('info', '--format', '{{.ServerVersion}}')
    const gradle = spawnSync(windows ? '.\\gradlew.bat -q verificationBootJarPath' : './gradlew',
      windows ? [] : ['-q', 'verificationBootJarPath'], {
        cwd: backend, shell: windows, encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true, timeout: 300_000,
    })
    if (gradle.status !== 0) throw new Error('bootJar failed')
    const path = gradle.stdout.match(/^ASKVERIFY_JAR=(.+)$/m)?.[1]
    if (!path) throw new Error('Gradle did not report its bootJar path')
    return path
  })

  const dbPassword = randomBytes(24).toString('hex')
  const db = await step('PostgreSQL ready', () => service('postgres', 'postgres:17', 5432, [
    '--env', 'POSTGRES_DB=askverify', '--env', 'POSTGRES_USER=askverify',
    '--env', `POSTGRES_PASSWORD=${dbPassword}`,
  ], [], container => {
    // TCP readiness excludes the entrypoint's temporary Unix-socket server.
    docker('exec', container, 'pg_isready', '-h', loopback, '-U', 'askverify', '-d', 'askverify')
    return true
  }))
  const redis = await step('Redis ready', () => service('redis', 'redis:7', 6379, [],
    ['redis-server', '--save', '', '--appendonly', 'no'],
    container => docker('exec', container, 'redis-cli', 'PING') === 'PONG'))

  const port = await freePort()
  const api = `http://${loopback}:${port}/api`
  const web = await step('Vite ready', async () => {
    vite = await createServer({
      root: frontend,
      envDir: false,
      envPrefix: [],
      cacheDir: join(workDir, 'vite-cache'),
      define: { 'import.meta.env.VITE_API_BASE_URL': JSON.stringify(api) },
      server: { host: loopback, port: 0, strictPort: true, open: false, ws: false },
      logLevel: 'silent',
    })
    await vite.listen()
    const address = vite.httpServer.address()
    if (address.address !== loopback) throw new Error('Vite must bind to loopback')
    return `http://${loopback}:${address.port}`
  })

  await step('Spring Boot and public API ready', async () => {
    const bound = launchBackend({ jar, port, db, dbPassword, redis, web })
    await waitFor(async () => {
      if (!bound()) return false
      try {
        const response = await fetch(api + '/categories', { signal: AbortSignal.timeout(2000) })
        if (!response.ok) return false
        return (await response.json()).length > 0
      } catch {
        return false
      }
    })
  })

  await step('Chromium ready', async () => {
    browser = await chromium.launch()
    observe({ chromium: browser.version() })
  })
  await verifyScenario({
    browser, api, web, evidenceDir, step, observe,
    sql: statement => docker('exec', db.container, 'psql', '-XAt', '-v', 'ON_ERROR_STOP=1',
      '-U', 'askverify', '-d', 'askverify', '-c', statement),
  })
} catch {
  process.exitCode = 1
  observe({ result: signal.aborted ? 'interrupted' : 'verification failed' })
} finally {
  phase = 'Cleanup'
  async function cleanup(resource, action) {
    try {
      await action()
      observe({ resource, result: 'removed' })
    } catch {
      process.exitCode = 1
      observe({ resource, result: 'cleanup failed' })
    }
  }
  if (browser) await cleanup('Chromium', () => browser.close())
  if (vite) await cleanup('Vite', () => vite.close())
  if (apiProcess) await cleanup('Spring Boot', closeBackend)
  for (const container of containerIds.reverse()) {
    await cleanup(container, () => docker('rm', '--force', '--volumes', container))
  }
  if (workDir) await cleanup('temporary runtime files', () => rm(workDir, { recursive: true, force: true }))
  if (evidenceDir) {
    await writeFile(join(evidenceDir, 'observations.json'), JSON.stringify(entries, null, 2) + '\n')
  }
}
