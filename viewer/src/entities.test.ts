import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'

// The viewer reads the schema that only the logger synchronizes.
test('viewer entities are identical to the logger entities', () => {
  const viewer = path.resolve('src', 'entities')
  const logger = path.resolve('..', 'logger', 'src', 'entities')
  const files = fs.readdirSync(logger).sort()
  assert.deepEqual(fs.readdirSync(viewer).sort(), files)
  for (const file of files) {
    assert.equal(
      fs.readFileSync(path.join(viewer, file), 'utf8'),
      fs.readFileSync(path.join(logger, file), 'utf8'),
      file
    )
  }
})
