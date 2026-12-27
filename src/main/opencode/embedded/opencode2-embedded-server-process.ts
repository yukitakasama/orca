import { spawnProcess } from '@orca/process-host'
import {
  forceTerminateProcessTree,
  signalProcessTree
} from '@orca/process-host/process-tree-termination'
import { createOutputSink } from '@orca/process-host/bounded-output-sink'
import type { ChildProcess } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { withTimeout } from '../../../shared/concurrency/promise-timeout-fallback'
import { agentAccountHomeEnv } from '../../mcp-servers/agent-account-home-env'
import type { ProviderChild } from '../../provider-process/provider-child'
import { spawnProviderProcess } from '../../provider-process/provider-process-spawn'
import { createProviderSpawnSpec } from '../../provider-process/provider-process-supervisor'
import { stopSupervisedChildProcess } from '../../provider-process/supervised-child-process-stop'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { structuredAgentRuntimeMetadata } from '../../runtime/agent-session/installation/structured-agent-runtime-metadata'
import { structuredAgentHostLaunchSources } from '../../runtime/agent-session/launch/structured-agent-launch-support'

export const OPENCODE2_EMBEDDED_TIMEOUT_MS = 15_000
const SUPERVISOR_PIPE_CLOSE_MS = 1_000
const SERVER_STOP_SITE = 'opencode2-embedded-server'

export type EmbeddedOpenCodeServer = {
  origin: string
  password: string
  child: ProviderChild
  unsupervisedChild: ChildProcess | null
  supervised: boolean
  closed: Promise<boolean>
  rootExited: () => boolean
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

async function resolveServerProgram(runtime: OrcaRuntimeService): Promise<{
  command: string
  args: string[]
  env: Record<string, string>
}> {
  const abort = new AbortController()
  let sources: Awaited<ReturnType<typeof structuredAgentHostLaunchSources>>
  try {
    sources = await structuredAgentHostLaunchSources('opencode2', runtime, abort.signal)
  } finally {
    abort.abort()
  }
  const accountEnv = agentAccountHomeEnv('opencode2', sources.accountHome, sources.env)
  const program = structuredAgentRuntimeMetadata('opencode2')?.chatProgram
  if (!program) {
    throw new Error('OpenCode 2 chat launch is unavailable on this host.')
  }
  const env: Record<string, string> = {}
  for (const [key, value] of Object.entries(accountEnv)) {
    if (typeof value === 'string') {
      env[key] = value
    }
  }
  const resolved = await program.resolve(env, sources.commandSettings)
  for (const [key, value] of Object.entries(resolved.env ?? {})) {
    if (typeof value === 'string') {
      env[key] = value
    }
  }
  // ACP launch env selects the ACP client; the embedded UI is the server's own web client.
  delete env.OPENCODE_CLIENT
  delete env.OPENCODE_ENABLE_QUESTION_TOOL
  // The server stays on loopback with its own random port; `--standalone` is a TUI flag.
  return {
    command: resolved.command,
    args: [
      ...resolved.prefixArgs.filter((arg) => arg !== '--standalone'),
      'serve',
      '--hostname',
      '127.0.0.1',
      '--port',
      '0'
    ],
    env
  }
}

async function stopChild(
  child: ProviderChild,
  supervised: boolean,
  closed: Promise<boolean>,
  exited: () => boolean,
  unsupervisedChild: ChildProcess | null
): Promise<boolean> {
  if (supervised) {
    if (child.ownerScopeReady && !child.pid) {
      child.kill()
      if (await withTimeout(closed, SUPERVISOR_PIPE_CLOSE_MS, false)) {
        return child.groupVerdict === 'exited'
      }
      return false
    }
    if (!child.pid && !child.ready) {
      return true
    }
    const { root } = await stopSupervisedChildProcess(child, { site: SERVER_STOP_SITE })
    if (root !== 'exited' || child.groupVerdict !== 'exited') {
      return false
    }
    return withTimeout(closed, SUPERVISOR_PIPE_CLOSE_MS, false)
  }
  if (exited()) {
    return true
  }
  if (unsupervisedChild) {
    await signalProcessTree(unsupervisedChild, 'SIGTERM')
    if (await withTimeout(closed, 1_500, false)) {
      return true
    }
    return forceTerminateProcessTree(unsupervisedChild)
  }
  return false
}

/** Spawn a private loopback OpenCode 2 server and wait until it prints its loopback address. */
export async function startOpenCode2EmbeddedServer(
  runtime: OrcaRuntimeService,
  cwd: string
): Promise<EmbeddedOpenCodeServer> {
  const password = randomBytes(32).toString('base64url')
  const resolved = await resolveServerProgram(runtime)
  const env = { ...resolved.env, OPENCODE_PASSWORD: password }
  const spawnSpec = createProviderSpawnSpec(
    {
      command: resolved.command,
      args: resolved.args,
      cwd
    },
    env,
    process.platform,
    { lifetime: 'one-shot' }
  )
  const unsupervisedChild = !spawnSpec.supervised
    ? spawnProcess({
        program: spawnSpec.program,
        args: spawnSpec.args,
        cwd,
        env: spawnSpec.env,
        stdio: ['pipe', 'pipe', 'pipe']
      })
    : null
  const child: ProviderChild = unsupervisedChild ?? spawnProviderProcess(spawnSpec)
  const output = createOutputSink(16_384)
  let childClosed = false
  let rootExited = false
  let failed = false
  const closed = new Promise<boolean>((resolve) => {
    child.once('close', () => {
      childClosed = true
      resolve(true)
    })
  })
  child.on('error', () => {
    failed = true
  })
  child.once('exit', () => {
    rootExited = true
    failed = true
  })
  child.stdout.on('data', output.write)
  child.stdout.on('error', () => {
    failed = true
  })
  child.stderr.on('error', () => {
    failed = true
  })
  child.stderr.resume()
  child.stdin.on('error', () => {
    failed = true
  })
  child.stdin.end()
  let origin: string | null = null
  try {
    if (child.ownerScopeReady) {
      await withTimeout(child.ownerScopeReady, OPENCODE2_EMBEDDED_TIMEOUT_MS, undefined)
    }
    const deadline = Date.now() + OPENCODE2_EMBEDDED_TIMEOUT_MS
    while (!failed && !rootExited && Date.now() < deadline) {
      const address = output
        .text()
        .match(/^server listening on (http:\/\/127\.0\.0\.1:\d+)\s*$/m)?.[1]
      if (address) {
        origin = address
        break
      }
      await delay(50)
    }
    if (!origin) {
      throw new Error('OpenCode 2 server did not become ready.')
    }
  } catch (error) {
    const stopped = await stopChild(
      child,
      spawnSpec.supervised,
      closed,
      () => rootExited || childClosed,
      unsupervisedChild
    ).catch(() => false)
    if (!stopped) {
      console.warn('[opencode2-embedded] could not stop the failed OpenCode server')
    }
    throw error
  }
  return {
    origin,
    password,
    child,
    unsupervisedChild,
    supervised: spawnSpec.supervised,
    closed,
    rootExited: () => rootExited
  }
}

export async function stopOpenCode2EmbeddedServer(server: EmbeddedOpenCodeServer): Promise<void> {
  try {
    const stopped = await stopChild(
      server.child,
      server.supervised,
      server.closed,
      () => server.rootExited(),
      server.unsupervisedChild
    )
    if (!stopped) {
      console.warn('[opencode2-embedded] could not stop the OpenCode server')
    }
  } catch (error) {
    console.warn('[opencode2-embedded] stopping the OpenCode server failed', error)
  }
}
