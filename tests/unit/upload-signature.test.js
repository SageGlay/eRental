import assert from 'node:assert/strict'
import { test } from 'node:test'
import { savePhotoChanges } from '../../src/lib/listingSave.js'
import { handoverPath, isEvidencePhotoPath } from '../../src/lib/secureHandover.js'
import { hasUploadSignature } from '../../src/lib/uploadSignature.js'

test('compares supported upload bytes with their declared media type', async () => {
  const media = [
    ['image/jpeg', Uint8Array.of(255, 216, 255, 217)],
    ['image/png', Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10)],
    ['image/webp', 'RIFF1234WEBP'],
    ['application/pdf', '%PDF-1.4'],
  ]
  for (const [type, bytes] of media) {
    assert.equal(await hasUploadSignature(new Blob([bytes], { type })), true)
    assert.equal(await hasUploadSignature(new Blob([bytes], { type: 'text/plain' })), false)
  }
  assert.equal(await hasUploadSignature(new Blob(['RIFF'], { type: 'image/webp' })), false)
  assert.equal(await hasUploadSignature({ type: 'image/png', slice() { throw Error('unreadable') } }), false)
})

test('a mislabeled listing photo is rejected before storage or photo metadata writes', async () => {
  const task = {
    file: new Blob(['Unexpected format'], { type: 'image/png' }),
    storage_path: 'synthetic/photo.png',
  }
  const client = {
    storage: { from: () => ({
      upload: () => assert.fail('Invalid photo reached Storage'),
    }) },
    from: () => assert.fail('Invalid photo reached PostgREST'),
  }
  let changes = 0
  await savePhotoChanges(client, {
    listingId: 'synthetic',
    uploads: [task],
    removals: [],
    onChange: () => { changes += 1 },
  })
  assert.equal(changes, 1)
  assert.equal(task.attempted, undefined)
  assert.match(task.error, /contents do not match/)
})

test('evidence previews accept only an exact pair of UUIDs with a JPEG suffix', () => {
  const booking = '90000000-0000-4000-8000-000000000001'
  const photo = '90000000-0000-4000-8000-000000000002'
  const path = handoverPath(booking, photo)
  assert.equal(isEvidencePhotoPath(path), true)
  for (const outside of ['../' + path, '/' + path, path + '?x=1', booking + '/' + photo + '.pdf', path + '/extra', null]) {
    assert.equal(isEvidencePhotoPath(outside), false)
  }
})
