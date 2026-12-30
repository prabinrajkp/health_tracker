// API keys never leave the phone in a backup. The JSON file is kept, shared and
// emailed, so a key inside it is a key given away. See docs/real_data_insights_plan.md, Phase 0.

export const SECRET_KEYS = ['openrouter_api_key', 'groq_api_key']

const isSecret = (row) => SECRET_KEYS.includes(row?.key)

// The config rows that may be written to a backup file.
export const backupConfigRows = (rows = []) => rows.filter(r => !isSecret(r))

/**
 * The config rows to write when restoring. Keys the phone already holds are kept as
 * they are. A backup made before this change may still carry keys: they are used only
 * to fill a key the phone does not have, so moving to a new phone with an old backup
 * still works and nothing already on this phone is overwritten.
 */
export function restoreConfigRows(rows = [], phoneRows = []) {
  const held = new Set(phoneRows.filter(r => isSecret(r) && r.value).map(r => r.key))
  return rows.filter(r => !isSecret(r) || (r.value && !held.has(r.key)))
}

// True when a backup file still carries a key, so the user can be told.
export const backupHasKeys = (rows = []) => rows.some(r => isSecret(r) && r.value)

// Rules that are dated: they apply from a day onward and only make sense with the history they
// were made against. A restore brings the backup's history, so a phone's own copy must go when the
// backup has none, or it would be applied to days it never saw (an old backup restored onto a
// phone set up since, for instance, would read Mifflin–St Jeor from the start).
// `migration_v9_unpin_defaults` is here so a backup made before that clean-up, restored onto a phone that
// has run it, makes the clean-up run again (the phone's flag is dropped when the backup lacks it).
export const DATED_RULE_KEYS = ['energy_basis_history', 'personal_targets', 'recalc_undo', 'complete_days', 'experiment', 'experiment_history', 'migration_v9_unpin_defaults']

export const staleRuleKeys = (backupRows = []) => {
  const has = new Set(backupRows.map(r => r?.key))
  return DATED_RULE_KEYS.filter(k => !has.has(k))
}

// ── Restoring ────────────────────────────────────────────────────────────────
// Tables with one row a day and an automatic id. A backup row keeps its date but not its id: the
// phone's own ids are different, so an id carried over could overwrite another day's row on the phone.
export const DATE_TABLES = ['diet_logs', 'workout_logs', 'sleep_logs', 'daily_scores', 'weight_logs', 'water_logs']

/**
 * What a restore will write, worked out before anything is touched, so it can all be done in one
 * transaction and a file that fails halfway leaves the phone as it was.
 */
export function planRestore(data = {}, phoneConfig = []) {
  const config = data.config || []
  const dated = {}
  for (const table of DATE_TABLES) dated[table] = (data[table] || []).map(({ id, ...row }) => row)
  const sick = data.sick_days || []
  return {
    configRows: restoreConfigRows(config, phoneConfig),
    // The backup's history replaces the phone's rules, or leaves none, but only if the backup has a config at all
    staleKeys: config.length ? staleRuleKeys(config) : [],
    dated,
    sick,
    nudges: data.nudge_log || [],          // keeps its ids: a second import replaces rows, it does not repeat them
    sickDates: sick.map(r => r.date),
  }
}
