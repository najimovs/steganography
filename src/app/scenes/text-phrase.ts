const segmenter = typeof Intl.Segmenter === 'function'
  ? new Intl.Segmenter(undefined, { granularity: 'grapheme' })
  : undefined

export function phraseGlyphs(phrase: string) {
  // Bound the work for a full-size payload. A cluster that crosses the sample
  // boundary is omitted in its entirety, including its combining characters.
  const sample = phrase.slice(0, 512)
  const truncated = sample.length < phrase.length
  const glyphs: string[] = []
  if (segmenter) {
    for (const { segment, index } of segmenter.segment(sample)) {
      if (truncated && index + segment.length === sample.length) break
      glyphs.push(segment)
      if (glyphs.length === 24) break
    }
  } else {
    // Older engines still shape complete words in the canvas text renderer.
    const words = sample.match(/\S+|\s+/gu) ?? []
    if (truncated) words.pop()
    glyphs.push(...words.slice(0, 24))
  }
  return glyphs
}
