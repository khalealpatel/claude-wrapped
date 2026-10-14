// The activity-panel mod's $.state contract, and the slice of activity.v1
// (reference/activity.v1.schema.json in claude-wrapped) the panel reads.

export type Range = 'all' | '7d' | '30d'
export type Tab = 'overview' | 'models'

// One styled run of a drawn line (terminal), and a line of them.
export type Seg = { t: string; c?: string; b?: true; d?: true; bg?: string }
export type Line = Seg[]

export type M<T> = { value: T | 'UNKNOWN'; provenance: string }
export type ModelRow = { model: string; display_name: string | null; tokens: number; input: number; output: number; cache_read: number; cache_write: number; share_pct: string }
export type DailyModelTokens = { date: string; tokens_by_model: Record<string, number> }[]

export type TerminalRange = {
  from_key: string | null
  sessions: M<number>
  messages: M<number>
  tokens: { total: M<number>; input: M<number>; output: M<number>; cache_read: M<number>; cache_write: M<number> }
  longest_session_ms: M<number | null>
  active_days: M<number>
  days_denominator: M<number>
  longest_streak: M<number>
  most_active_day: M<string | null>
  peak_hour: M<number | null>
  favorite_model: M<string | null>
  models: ModelRow[]
  daily_model_tokens: DailyModelTokens
  fun_fact_candidates: { kind: 'tokens' | 'duration'; subject: string; multiple: number; text: string }[]
}

export type DesktopRange = {
  from_key: string | null
  sessions: M<number>
  messages: M<number>
  total_tokens: M<number>
  active_days: M<number>
  favorite_model: M<string | null>
  models: ModelRow[]
  chart_days: DailyModelTokens
  books_candidates: { book: string; times: number; text: string }[]
}

export type Activity = {
  schema_version: '1.0.0'
  generated_at: string
  timezone: string
  source: { mode: 'live' | 'archive'; projects_label: string; files_scanned: number; malformed_line_count: number; tail_read_files: number }
  today: { utc_date: string; local_date: string }
  terminal: {
    definition: string
    day_key: 'utc'
    current_streak: M<number>
    ranges: Record<Range, TerminalRange>
    heatmap: { weeks: number; percentiles: { p25: number; p50: number; p75: number } | null; days: { date: string; count: number; level: number; future: boolean }[] }
  }
  desktop: {
    definition: string
    day_key: 'local'
    window_from: string
    seeded_from_cache: boolean
    peak_hour: M<number | null>
    streaks: { current: M<number>; longest: M<number> }
    ranges: Record<Range, DesktopRange>
    heatmap: { days: { date: string; count: number; lightness: number | null; future: boolean }[] }
  }
  plus: {
    active_hours: { global_timeline_hours: M<number>; threshold_minutes: number }
    concurrency: { peak_lanes: M<number>; mean_lanes: M<number> }
    cost_usd: { low: M<number>; high: M<number>; assumed_models: string[]; pricing_source: string }
    per_project: { project: string; sessions: number; active_hours: number; tokens: number; provenance: 'measured' }[]
    per_day: { date: string; sessions: number; messages: number; tokens: number; active_hours: number; provenance: 'measured' }[]
  }
}

// What the panel draws from: never a computed or defaulted number. A refresh that fails after a
// good one keeps that payload, stale, with the failure as `note`; `error` is only for a session
// that has never had a good payload.
export type Load =
  | { status: 'loading' }
  | { status: 'ok'; payload: Activity; fetchedAt: number; isStale: boolean; note?: string }
  | { status: 'error'; message: string; lastGoodAt: string | null }

// Auto-open at session start, once per session: `pending` until the terminal says whether it
// docks panes, then `opened` or `skipped`.
export type AutoOpen = 'idle' | 'pending' | 'opened' | 'skipped'
// T-a10: what the footer says for 2 s after ctrl+s.
export type CopyState = 'idle' | 'copying' | 'copied' | 'failed'

export type View = { tab: Tab; range: Range; offset: number; deskTab: Tab; deskRange: Range; showAll: boolean; plusDay: string | null }

declare module 'claude-code' {
  interface PluginState {
    'activity-panel': { load: Load; view: View; band: boolean; auto: AutoOpen; copy: CopyState }
  }
}
