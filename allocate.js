/**
 * Scratch-directory naming for the no-workspace plugin.
 *
 * The layout is `<base>/<yyyy-mm-dd>/<ddd>`, where `<ddd>` is the smallest
 * positive integer that is still free in that day's directory, padded to three
 * digits. Only Node built-ins are used here so the rules can be unit tested
 * outside the Harness runtime.
 */
import { mkdir, readdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { isAbsolute, join, relative, resolve, sep } from 'node:path'

/** Shipped setting default: a folder under the user's Documents. */
export const DEFAULT_BASE_DIRECTORY = '~/Documents/dsh-default-workspace'

/** Shipped setting default: the display title of the auto-created workspace. */
export const DEFAULT_WORKSPACE_TITLE = '无工作区'

/** Padding used for the auto-incrementing directory number. */
const NUMBER_WIDTH = 3

/** A valid increment component: three or more digits, so `1000` keeps working. */
const NUMBER_PATTERN = /^\d{3,}$/

/** A valid local-date component. */
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/

/**
 * Expand `~` and normalize one configured base directory.
 * @param input - raw setting value; `~` alone or `~/…` expands to the home directory.
 * @returns the absolute normalized path, or `undefined` for a blank value.
 */
export function expandHome(input) {
  const value = typeof input === 'string' ? input.trim() : ''
  if (value === '') return undefined
  const expanded = value === '~'
    ? homedir()
    : /^~[/\\]/.test(value) ? join(homedir(), value.slice(2)) : value
  return resolve(homedir(), expanded)
}

/**
 * Format one instant as a local calendar date.
 * @param now - instant to format; defaults to the current time.
 * @returns `YYYY-MM-DD` in the host's local time zone.
 */
export function localDate(now = new Date()) {
  const month = String(now.getMonth() + 1).padStart(2, '0')
  const day = String(now.getDate()).padStart(2, '0')
  return `${now.getFullYear()}-${month}-${day}`
}

/**
 * Format an increment for a directory name.
 * @param value - positive integer.
 * @returns the zero-padded name, e.g. `007`.
 */
export function formatScratchNumber(value) {
  return String(value).padStart(NUMBER_WIDTH, '0')
}

/**
 * Create the next free `<base>/<date>/<number>` directory.
 *
 * Missing day directories are created. Existing numeric entries (files
 * included) are treated as taken, so the result never collides with an entry
 * that already occupies the name.
 * @param basePath - absolute scratch root.
 * @param now - instant deciding the day directory; defaults to the current time.
 * @returns the absolute path of the created directory.
 * @throws when the filesystem rejects the creation for a reason other than a
 *   name collision.
 */
export async function nextScratchPath(basePath, now = new Date()) {
  const dayDirectory = join(basePath, localDate(now))
  await mkdir(dayDirectory, { recursive: true })

  let names = []
  try {
    names = await readdir(dayDirectory)
  } catch (error) {
    if (error?.code !== 'ENOENT') throw error
  }

  let highest = 0
  for (const name of names) {
    if (!NUMBER_PATTERN.test(name)) continue
    highest = Math.max(highest, Number(name))
  }

  // A concurrent non-plugin writer can still take the name; walk forward.
  for (let attempt = 0; attempt < 1000; attempt += 1) {
    const candidate = join(dayDirectory, formatScratchNumber(highest + 1 + attempt))
    try {
      await mkdir(candidate)
      return candidate
    } catch (error) {
      if (error?.code !== 'EEXIST') throw error
    }
  }
  throw new Error(`no-workspace: could not allocate a directory under ${JSON.stringify(dayDirectory)}`)
}

/**
 * Whether a path is one of this plugin's scratch directories under `basePath`.
 * @param basePath - absolute scratch root.
 * @param candidate - absolute or missing path to test.
 * @returns `true` when the path is exactly `<base>/<date>/<number>`.
 */
export function isScratchPath(basePath, candidate) {
  if (typeof candidate !== 'string' || candidate === '' || !isAbsolute(candidate)) return false
  const rest = relative(basePath, candidate)
  if (rest === '' || rest.startsWith('..') || isAbsolute(rest)) return false
  const parts = rest.split(sep)
  return parts.length === 2
    && DATE_PATTERN.test(parts[0])
    && NUMBER_PATTERN.test(parts[1])
}
