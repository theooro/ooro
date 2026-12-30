import sharp from 'sharp'

/** Decode within an explicit pixel budget. PDF needs a separate reviewed decoder and stays blocked. */
export async function validatePrivateDocumentImage(content: Buffer, contentType: string) {
  const png = content.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
  const jpeg = content.length >= 3 && content[0] === 255 && content[1] === 216 && content[2] === 255
  if (!((contentType === 'image/png' && png) || (contentType === 'image/jpeg' && jpeg))) return false
  try {
    const image = sharp(content, { limitInputPixels: 16_000_000, failOn: 'warning', animated: false })
    const meta = await image.metadata()
    if (!meta.width || !meta.height || meta.width * meta.height > 16_000_000 || (meta.pages ?? 1) !== 1) return false
    if ((contentType === 'image/png' && meta.format !== 'png') || (contentType === 'image/jpeg' && meta.format !== 'jpeg')) return false
    // metadata() alone does not decode the payload; truncated/corrupt compressed data must fail too.
    await image.raw().toBuffer()
    return true
  } catch { return false }
}
