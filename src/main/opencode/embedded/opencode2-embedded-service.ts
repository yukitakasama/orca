import { app } from 'electron'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { z } from 'zod'
import {
  OPENCODE2_EMBEDDED_GUEST_PARTITION,
  type OpenCode2EmbeddedEnsureInput,
  type OpenCode2EmbeddedEnsureResult,
  type OpenCode2EmbeddedSendPromptResult,
  type OpenCode2EmbeddedSessionActivity,
  type OpenCode2EmbeddedSessionRecord
} from '../../../shared/opencode2-embedded/contract'
import { getProfileUserDataPath } from '../../orca-profiles/profile-storage-paths'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { createOpenCodeTextTaskHttp } from '../text-tasks/opencode-text-task-http'
import { setOpenCode2EmbeddedGuestPolicy } from './opencode2-embedded-guest-policy'
import {
  OPENCODE2_EMBEDDED_TIMEOUT_MS,
  startOpenCode2EmbeddedServer,
  stopOpenCode2EmbeddedServer,
  type EmbeddedOpenCodeServer
} from './opencode2-embedded-server-process'

const SESSION_FILE = 'opencode2-embedded-sessions.json'

const createdSessionSchema = z.looseObject({ id: z.string().min(1) })
const persistedSessionsSchema = z.record(
  z.string(),
  z.looseObject({
    opencodeSessionId: z.string().min(1),
    worktreeId: z.string(),
    directory: z.string(),
    createdAt: z.number(),
    updatedAt: z.number()
  })
)

function errorText(error: unknown): string {
  return error instanceof Error && error.message
    ? error.message
    : 'OpenCode 2 could not start its local server.'
}

function sessionFilePath(): string {
  return join(getProfileUserDataPath(), SESSION_FILE)
}

function readPersistedSessions(): Map<string, OpenCode2EmbeddedSessionRecord> {
  const file = sessionFilePath()
  if (!existsSync(file)) {
    return new Map()
  }
  try {
    const parsed = persistedSessionsSchema.safeParse(JSON.parse(readFileSync(file, 'utf8')))
    if (!parsed.success) {
      return new Map()
    }
    return new Map(Object.entries(parsed.data))
  } catch {
    return new Map()
  }
}

function writePersistedSessions(records: Map<string, OpenCode2EmbeddedSessionRecord>): void {
  const file = sessionFilePath()
  try {
    mkdirSync(dirname(file), { recursive: true })
    const temp = `${file}.${process.pid}.tmp`
    writeFileSync(temp, JSON.stringify(Object.fromEntries(records), null, 2), 'utf8')
    renameSync(temp, file)
  } catch (error) {
    console.warn('[opencode2-embedded] could not persist session mapping', error)
  }
}

/** Owns the private loopback OpenCode 2 server and the Orca-chat to OpenCode-session mapping. */
export class OpenCode2EmbeddedService {
  private readonly sessions = readPersistedSessions()
  private readonly ensuring = new Map<string, Promise<OpenCode2EmbeddedEnsureResult>>()
  private server: EmbeddedOpenCodeServer | null = null
  private serverStart: Promise<EmbeddedOpenCodeServer> | null = null
  private disposed = false
  private disposePromise: Promise<void> | null = null

  constructor(private readonly runtime: OrcaRuntimeService) {
    this.installQuitCleanup()
  }

  getSession(sessionId: string): OpenCode2EmbeddedSessionRecord | null {
    return this.sessions.get(sessionId) ?? null
  }

  async ensureSession(input: OpenCode2EmbeddedEnsureInput): Promise<OpenCode2EmbeddedEnsureResult> {
    const existing = this.ensuring.get(input.sessionId)
    if (existing) {
      return existing
    }
    const work = this.ensureSessionInner(input).finally(() => {
      if (this.ensuring.get(input.sessionId) === work) {
        this.ensuring.delete(input.sessionId)
      }
    })
    this.ensuring.set(input.sessionId, work)
    return work
  }

  private async ensureSessionInner(
    input: OpenCode2EmbeddedEnsureInput
  ): Promise<OpenCode2EmbeddedEnsureResult> {
    try {
      const server = await this.ensureServer(input.directory)
      let record = this.sessions.get(input.sessionId)
      if (!record) {
        const created = await this.createServerSession(server, input)
        record = {
          opencodeSessionId: created.id,
          worktreeId: input.worktreeId,
          directory: input.directory,
          createdAt: Date.now(),
          updatedAt: Date.now()
        }
        this.sessions.set(input.sessionId, record)
        writePersistedSessions(this.sessions)
        this.syncGuestPolicy()
      }
      return {
        ok: true,
        url: this.sessionUrl(server, record),
        partition: OPENCODE2_EMBEDDED_GUEST_PARTITION,
        opencodeSessionId: record.opencodeSessionId,
        directory: record.directory
      }
    } catch (error) {
      return { ok: false, error: errorText(error) }
    }
  }

  async sendPrompt(sessionId: string, text: string): Promise<OpenCode2EmbeddedSendPromptResult> {
    try {
      const server = this.server
      if (!server) {
        return { ok: false, error: 'OpenCode 2 server is not running.' }
      }
      const record = this.sessions.get(sessionId)
      if (!record) {
        return { ok: false, error: 'OpenCode 2 chat is not ready.' }
      }
      const http = createOpenCodeTextTaskHttp(server.origin, server.password, '', 'opencode', 'v2')
      await http.request(
        'POST',
        `/api/session/${encodeURIComponent(record.opencodeSessionId)}/prompt`,
        { text },
        AbortSignal.timeout(OPENCODE2_EMBEDDED_TIMEOUT_MS)
      )
      return { ok: true }
    } catch {
      return { ok: false, error: 'OpenCode 2 rejected the initial prompt.' }
    }
  }

  async sessionActivity(sessionId: string): Promise<OpenCode2EmbeddedSessionActivity> {
    const server = this.server
    const record = this.sessions.get(sessionId)
    if (!server || !record) {
      return 'unknown'
    }
    try {
      const http = createOpenCodeTextTaskHttp(server.origin, server.password, '', 'opencode', 'v2')
      const reply = await http.request(
        'GET',
        `/api/session/${encodeURIComponent(record.opencodeSessionId)}/message?limit=1&order=desc`,
        undefined,
        AbortSignal.timeout(OPENCODE2_EMBEDDED_TIMEOUT_MS)
      )
      const parsed = z.array(z.unknown()).safeParse(reply)
      if (!parsed.success) {
        return 'unknown'
      }
      return parsed.data.length > 0 ? 'started' : 'empty'
    } catch {
      return 'unknown'
    }
  }

  releaseSession(sessionId: string): void {
    if (!this.sessions.delete(sessionId)) {
      return
    }
    writePersistedSessions(this.sessions)
    this.syncGuestPolicy()
  }

  async dispose(): Promise<void> {
    if (this.disposePromise) {
      return this.disposePromise
    }
    this.disposed = true
    const pendingStart = this.serverStart
    this.serverStart = null
    this.disposePromise = (async () => {
      if (pendingStart) {
        await pendingStart.catch(() => undefined)
      }
      await this.stopServer()
    })().finally(() => {
      this.disposePromise = null
    })
    return this.disposePromise
  }

  private syncGuestPolicy(): void {
    setOpenCode2EmbeddedGuestPolicy(
      this.server?.origin ?? null,
      [...this.sessions.values()].map((record) => record.opencodeSessionId)
    )
  }

  private async createServerSession(
    server: EmbeddedOpenCodeServer,
    input: OpenCode2EmbeddedEnsureInput
  ): Promise<{ id: string }> {
    const http = createOpenCodeTextTaskHttp(server.origin, server.password, '', 'opencode', 'v2')
    const title = input.title?.trim()
    const body = {
      ...(title ? { title } : {}),
      location: { directory: input.directory }
    }
    const reply = await http.request(
      'POST',
      '/api/session',
      body,
      AbortSignal.timeout(OPENCODE2_EMBEDDED_TIMEOUT_MS)
    )
    const parsed = createdSessionSchema.safeParse(reply)
    if (!parsed.success) {
      throw new Error('OpenCode 2 did not return a session.')
    }
    return parsed.data
  }

  private sessionUrl(
    server: EmbeddedOpenCodeServer,
    record: OpenCode2EmbeddedSessionRecord
  ): string {
    const url = new URL('/', server.origin)
    url.searchParams.set('session', record.opencodeSessionId)
    url.hash = `token=${encodeURIComponent(server.password)}`
    return url.toString()
  }

  private ensureServer(cwd: string): Promise<EmbeddedOpenCodeServer> {
    if (this.server) {
      return Promise.resolve(this.server)
    }
    if (this.serverStart) {
      return this.serverStart
    }
    const start = startOpenCode2EmbeddedServer(this.runtime, cwd)
      .then(async (server) => {
        if (this.serverStart === start) {
          this.serverStart = null
        }
        if (this.disposed) {
          await stopOpenCode2EmbeddedServer(server)
          throw new Error('OpenCode 2 service is shutting down.')
        }
        this.server = server
        this.syncGuestPolicy()
        server.child.once('close', () => {
          if (this.server === server) {
            this.server = null
            this.syncGuestPolicy()
          }
        })
        return server
      })
      .catch((error) => {
        if (this.serverStart === start) {
          this.serverStart = null
        }
        throw error
      })
    this.serverStart = start
    return start
  }

  private async stopServer(): Promise<void> {
    const server = this.server
    this.server = null
    this.syncGuestPolicy()
    if (server) {
      await stopOpenCode2EmbeddedServer(server)
    }
  }

  private installQuitCleanup(): void {
    app.on('will-quit', (event) => {
      if (!this.server && !this.serverStart) {
        return
      }
      event.preventDefault()
      const pending = this.disposePromise ?? this.dispose()
      void pending.finally(() => {
        app.quit()
      })
    })
  }
}

let service: OpenCode2EmbeddedService | null = null

export function getOpenCode2EmbeddedService(runtime: OrcaRuntimeService): OpenCode2EmbeddedService {
  if (!service) {
    service = new OpenCode2EmbeddedService(runtime)
  }
  return service
}
