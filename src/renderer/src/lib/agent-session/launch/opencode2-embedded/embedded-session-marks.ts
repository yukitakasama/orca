const STORAGE_KEY = 'orca.opencode2-embedded-sessions'

let cached: Set<string> | null = null

function readMarks(): Set<string> {
  if (cached) {
    return cached
  }
  cached = new Set()
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    if (raw) {
      const parsed: unknown = JSON.parse(raw)
      if (Array.isArray(parsed)) {
        for (const value of parsed) {
          if (typeof value === 'string' && value) {
            cached.add(value)
          }
        }
      }
    }
  } catch {
    // A blocked or malformed store simply forgets marks; main still knows persisted mappings.
  }
  return cached
}

function persistMarks(): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify([...readMarks()]))
  } catch {
    // Marks remain in memory for this window.
  }
}

export function isOpenCode2EmbeddedSessionMarked(sessionId: string): boolean {
  return readMarks().has(sessionId)
}

export function markOpenCode2EmbeddedSession(sessionId: string): void {
  const marks = readMarks()
  if (marks.has(sessionId)) {
    return
  }
  marks.add(sessionId)
  persistMarks()
}

export function unmarkOpenCode2EmbeddedSession(sessionId: string): void {
  const marks = readMarks()
  if (!marks.delete(sessionId)) {
    return
  }
  persistMarks()
}
