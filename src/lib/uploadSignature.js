// Keep a lightweight MIME/signature check at both upload and preview boundaries.
// Authorization, object ownership, size caps and allowed types remain server-side.
export async function hasUploadSignature(file) {
  if (!file) return false
  try {
    const bytes = new Uint8Array(await file.slice(0, 12).arrayBuffer())
    const text = (start, end) => String.fromCharCode(...bytes.subarray(start, end))
    switch (file.type) {
      case 'image/jpeg':
        return bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff
      case 'image/png':
        return bytes[0] === 0x89 && text(1, 4) === 'PNG' && bytes[4] === 13 &&
          bytes[5] === 10 && bytes[6] === 26 && bytes[7] === 10
      case 'image/webp':
        return text(0, 4) === 'RIFF' && text(8, 12) === 'WEBP'
      case 'application/pdf':
        return text(0, 5) === '%PDF-'
      default:
        return false
    }
  } catch {
    return false
  }
}
