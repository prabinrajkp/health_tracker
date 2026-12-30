// What the reminder times are when nobody has chosen one. A saved time equal to its default was
// never a choice (a Save writes every default it holds), so at launch it is treated as unset and
// the reminder follows the person's usual time again. See docs/scoring_rules_screen_plan.md.
export const DEFAULT_TIMES = { bed: '23:00', wake: '06:30', dinner: '20:00', lunch: '12:30', eveningLog: '22:00' }

// Done once, so a time someone chooses later (even one equal to a default) is never taken away
export const UNPIN_FLAG = 'migration_v9_unpin_defaults'

// config key -> its default
export const DEFAULT_BY_KEY = {
  bed_time: DEFAULT_TIMES.bed,
  wake_time: DEFAULT_TIMES.wake,
  dinner_reminder_time: DEFAULT_TIMES.dinner,
  lunch_reminder_time: DEFAULT_TIMES.lunch,
  evening_log_time: DEFAULT_TIMES.eveningLog,
}

/** The keys to clear: saved times equal to their default, and nothing at all once the clean-up has run. */
export function pinnedDefaultKeys(rows = [], flagRow = null) {
  if (flagRow) return []
  return rows.filter(r => r && DEFAULT_BY_KEY[r.key] === r.value).map(r => r.key)
}
