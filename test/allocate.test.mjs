import assert from 'node:assert/strict'
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import {
  DEFAULT_BASE_DIRECTORY,
  expandHome,
  formatScratchNumber,
  isScratchPath,
  localDate,
  nextScratchPath,
} from '../allocate.js'

test('expandHome resolves ~, relative values, and blanks', () => {
  assert.equal(expandHome('~/Documents/dsh-default-workspace'), join(homedir(), 'Documents/dsh-default-workspace'))
  assert.equal(expandHome('~'), homedir())
  assert.equal(expandHome('Documents/x'), join(homedir(), 'Documents/x'))
  assert.equal(expandHome('/tmp/scratch'), '/tmp/scratch')
  assert.equal(expandHome('   '), undefined)
  assert.equal(expandHome(DEFAULT_BASE_DIRECTORY), join(homedir(), 'Documents/dsh-default-workspace'))
})

test('localDate and numbering format', () => {
  assert.equal(localDate(new Date(2026, 11, 7, 23, 59)), '2026-12-07')
  assert.equal(localDate(new Date(2026, 0, 2)), '2026-01-02')
  assert.equal(formatScratchNumber(1), '001')
  assert.equal(formatScratchNumber(42), '042')
  assert.equal(formatScratchNumber(1000), '1000')
})

test('nextScratchPath creates the day directory and increments', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-no-workspace-'))
  try {
    const now = new Date(2026, 11, 7, 10, 0)
    const first = await nextScratchPath(root, now)
    assert.equal(first, join(root, '2026-12-07', '001'))
    const second = await nextScratchPath(root, now)
    assert.equal(second, join(root, '2026-12-07', '002'))
    const third = await nextScratchPath(root, now)
    assert.equal(third, join(root, '2026-12-07', '003'))

    // Non-numeric and out-of-range entries never enter the numbering.
    await writeFile(join(root, '2026-12-07', 'notes.txt'), 'x')
    await writeFile(join(root, '2026-12-07', '0001'), 'x')
    const fourth = await nextScratchPath(root, now)
    assert.equal(fourth, join(root, '2026-12-07', '004'))

    // A different day starts at 001.
    const nextDay = await nextScratchPath(root, new Date(2026, 11, 8, 1, 0))
    assert.equal(nextDay, join(root, '2026-12-08', '001'))

    const names = (await readdir(join(root, '2026-12-07'))).sort()
    assert.deepEqual(names, ['0001', '001', '002', '003', '004', 'notes.txt'])
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('isScratchPath only accepts <base>/<date>/<number>', () => {
  const base = '/tmp/base'
  assert.equal(isScratchPath(base, '/tmp/base/2026-12-07/001'), true)
  assert.equal(isScratchPath(base, '/tmp/base/2026-12-07/1000'), true)
  assert.equal(isScratchPath(base, '/tmp/base/2026-12-07/001/nested'), false)
  assert.equal(isScratchPath(base, '/tmp/base/2026-12-7/001'), false)
  assert.equal(isScratchPath(base, '/tmp/base/2026-12-07/1'), false)
  assert.equal(isScratchPath(base, '/tmp/base/2026-12-07'), false)
  assert.equal(isScratchPath(base, '/tmp/base'), false)
  assert.equal(isScratchPath(base, '/tmp/other/2026-12-07/001'), false)
  assert.equal(isScratchPath(base, 'relative/2026-12-07/001'), false)
  assert.equal(isScratchPath(base, undefined), false)
})
