import { splitLyricTranslation } from './lyrics.ts'
import type { DemoLyricLine, LyricWord } from '@/features/player/model/playerTypes'

const LRC_TIMESTAMP_RE = /\[(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?\]/gu
const ELRC_WORD_TAG_RE = /<(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?>/gu
const YRC_LINE_RE = /^\[(\d+),(\d+)\](.*)$/u
const YRC_TOKEN_RE = /\((\d+),(\d+)(?:,\d+)?\)([^(]*)/gu
const LRC_META_TAG_RE = /^\[[a-zA-Z]{1,12}:[^\]]*\]$/u

function parseClockSeconds(minutes: string, seconds: string, fraction?: string): number {
  const mins = Number(minutes)
  const secs = Number(seconds)
  if (!fraction) return mins * 60 + secs
  const denom = fraction.length === 1 ? 10 : fraction.length === 2 ? 100 : 1000
  return mins * 60 + secs + Number(fraction) / denom
}

function parseYrcOrQrcLine(rawLine: string, trackId: string, index: number): DemoLyricLine | null {
  const match = YRC_LINE_RE.exec(rawLine)
  if (!match) return null

  const lineStartMs = Number(match[1])
  const lineDurationMs = Number(match[2])
  const body = match[3]
  if (!Number.isFinite(lineStartMs) || !Number.isFinite(lineDurationMs)) return null

  const rawTokens: Array<{ startMs: number; durMs: number; text: string }> = []
  for (const token of body.matchAll(YRC_TOKEN_RE)) {
    const startMs = Number(token[1])
    const durMs = Number(token[2])
    const text = token[3] ?? ''
    if (!Number.isFinite(startMs) || !Number.isFinite(durMs) || !text) continue
    rawTokens.push({ startMs, durMs: Math.max(0, durMs), text })
  }

  if (!rawTokens.length) return null

  // NetEase YRC stores absolute ms for each word (wordStartMs >= lineStartMs),
  // while QRC/KRC variants store ms relative to lineStartMs.
  const firstToken = rawTokens[0]
  const isRelative = lineStartMs > 0
    && firstToken.startMs < lineStartMs
    && firstToken.startMs + firstToken.durMs <= lineDurationMs + 1000

  const words: LyricWord[] = rawTokens.map(token => {
    const absStartMs = isRelative ? lineStartMs + token.startMs : token.startMs
    const absEndMs = absStartMs + Math.max(20, token.durMs)
    return {
      text: token.text,
      startSeconds: absStartMs / 1000,
      endSeconds: absEndMs / 1000,
    }
  })

  const fullText = words.map(word => word.text).join('').trim()
  if (!fullText) return null

  const lineStartSec = lineStartMs / 1000
  const lastWordEnd = words[words.length - 1]?.endSeconds ?? lineStartSec
  const lineEndSec = lineDurationMs > 0
    ? Math.max((lineStartMs + lineDurationMs) / 1000, lastWordEnd)
    : lastWordEnd

  return {
    id: `${trackId}-yrc-${lineStartSec}-${index}`,
    timeSeconds: lineStartSec,
    endSeconds: lineEndSec,
    original: fullText,
    translation: '',
    words,
  }
}

function parseEnhancedLrcWords(
  rawBody: string,
  lineStartSeconds: number,
  shiftSeconds: number,
): { original: string; translation: string; words: LyricWord[]; endSeconds?: number } | null {
  const tags = [...rawBody.matchAll(ELRC_WORD_TAG_RE)]
  if (!tags.length) return null

  const words: LyricWord[] = []
  let explicitEndSeconds: number | undefined

  const prefix = rawBody.slice(0, tags[0].index ?? 0)
  const firstTagTime = parseClockSeconds(tags[0][1], tags[0][2], tags[0][3]) + shiftSeconds
  if (prefix.length > 0 && prefix.trim().length > 0) {
    words.push({
      text: prefix,
      startSeconds: lineStartSeconds,
      endSeconds: Math.max(lineStartSeconds + 0.02, firstTagTime),
    })
  }

  for (let i = 0; i < tags.length; i += 1) {
    const current = tags[i]
    const next = tags[i + 1]
    const tagStart = parseClockSeconds(current[1], current[2], current[3]) + shiftSeconds
    const textStart = (current.index ?? 0) + current[0].length
    const textEnd = next?.index ?? rawBody.length
    const chunk = rawBody.slice(textStart, textEnd)

    if (!chunk.length) {
      if (i === tags.length - 1) {
        explicitEndSeconds = tagStart
      }
      continue
    }

    const nextTime = next
      ? parseClockSeconds(next[1], next[2], next[3]) + shiftSeconds
      : undefined
    const endSeconds = nextTime !== undefined
      ? Math.max(tagStart + 0.02, nextTime)
      : tagStart + 0.35

    words.push({
      text: chunk,
      startSeconds: tagStart,
      endSeconds,
    })
  }

  if (!words.length) return null

  // Trim leading whitespace on first word and trailing whitespace on last word
  // while preserving inner spaces between words.
  words[0] = { ...words[0], text: words[0].text.replace(/^\s+/u, '') }
  const lastIdx = words.length - 1
  words[lastIdx] = { ...words[lastIdx], text: words[lastIdx].text.replace(/\s+$/u, '') }
  const cleanedWords = words.filter(word => word.text.length > 0)
  if (!cleanedWords.length) return null

  const fullText = cleanedWords.map(word => word.text).join('')
  if (!fullText.trim()) return null

  return {
    original: fullText,
    translation: '',
    words: cleanedWords,
    endSeconds: explicitEndSeconds,
  }
}

function finalizeWordEndTimes(lines: DemoLyricLine[], durationSeconds: number): DemoLyricLine[] {
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]
    if (!line.words?.length) continue
    const lastWord = line.words[line.words.length - 1]
    const nextStart = lines[i + 1]?.timeSeconds

    if (line.endSeconds !== undefined) {
      if (lastWord.endSeconds < line.endSeconds && line.endSeconds - lastWord.startSeconds <= 12) {
        // Keep word end intact if explicitly timed; only extend if it had placeholder duration.
        if (Math.abs(lastWord.endSeconds - (lastWord.startSeconds + 0.35)) < 0.001) {
          lastWord.endSeconds = Math.max(lastWord.startSeconds + 0.05, line.endSeconds)
        }
      }
      continue
    }

    // Fill open-ended last ELRC word using next line start (capped so long instrumental gaps don't stretch the last word).
    const fallbackEnd = nextStart !== undefined && nextStart > lastWord.startSeconds
      ? Math.min(nextStart, lastWord.startSeconds + 3.5)
      : durationSeconds > lastWord.startSeconds
        ? Math.min(durationSeconds, lastWord.startSeconds + 3.5)
        : lastWord.startSeconds + 0.8

    if (Math.abs(lastWord.endSeconds - (lastWord.startSeconds + 0.35)) < 0.001) {
      lastWord.endSeconds = Math.max(lastWord.startSeconds + 0.08, fallbackEnd)
    }
    line.endSeconds = lastWord.endSeconds
  }
  return lines
}

export function parseLyricsText(
  source: string | null | undefined,
  trackId: string,
  durationSeconds: number,
): DemoLyricLine[] {
  const trimmed = source?.trim()
  if (!trimmed) return []

  const synced: DemoLyricLine[] = []
  const plain: string[] = []

  for (const rawLine of trimmed.split(/\r?\n/u)) {
    const line = rawLine.trim()
    if (!line) continue

    // Ignore NetEase JSON credit header lines embedded in YRC payloads.
    if (line.startsWith('{') && line.endsWith('}')) continue

    const yrcLine = parseYrcOrQrcLine(line, trackId, synced.length)
    if (yrcLine) {
      synced.push(yrcLine)
      continue
    }

    if (LRC_META_TAG_RE.test(line)) continue

    const timestamps = [...line.matchAll(LRC_TIMESTAMP_RE)]
    const bodyWithoutLineTags = line.replace(/\[(?:\d{1,3}:\d{2}(?:[.:]\d{1,3})?|[^\]]+:[^\]]*)\]/gu, '').trim()

    if (!timestamps.length) {
      if (bodyWithoutLineTags) plain.push(bodyWithoutLineTags)
      continue
    }

    if (!bodyWithoutLineTags) continue

    const parsedTimes = timestamps.map(match => parseClockSeconds(match[1], match[2], match[3]))
    const hasWordTags = ELRC_WORD_TAG_RE.test(bodyWithoutLineTags)
    ELRC_WORD_TAG_RE.lastIndex = 0

    if (hasWordTags) {
      const baseTime = parsedTimes[0]
      for (const timeSeconds of parsedTimes) {
        const shift = timeSeconds - baseTime
        const parsed = parseEnhancedLrcWords(bodyWithoutLineTags, timeSeconds, shift)
        if (!parsed) continue
        synced.push({
          id: `${trackId}-${timeSeconds}-${synced.length}`,
          timeSeconds,
          endSeconds: parsed.endSeconds,
          original: parsed.original,
          translation: parsed.translation,
          words: parsed.words,
        })
      }
      continue
    }

    for (const timeSeconds of parsedTimes) {
      const split = splitLyricTranslation(bodyWithoutLineTags)
      synced.push({
        id: `${trackId}-${timeSeconds}-${synced.length}`,
        timeSeconds,
        original: split.original,
        translation: split.translation,
      })
    }
  }

  if (synced.length) {
    synced.sort((left, right) => left.timeSeconds - right.timeSeconds)
    return finalizeWordEndTimes(synced, durationSeconds)
  }

  return plain.map((text, index) => {
    const split = splitLyricTranslation(text)
    return {
      id: `${trackId}-plain-${index}`,
      timeSeconds: plain.length > 1 ? durationSeconds * index / plain.length : 0,
      original: split.original,
      translation: split.translation,
    }
  })
}
