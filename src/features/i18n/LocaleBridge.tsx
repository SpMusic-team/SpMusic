import { useEffect } from 'react'
import { invoke, isTauri } from '@tauri-apps/api/core'
import { SOURCE_LOCALE } from './registry'
import { translateText } from './translate'
import type { LocaleCode } from './types'
import { useLocale } from './useI18n'

const TRANSLATABLE_ATTRS = ['aria-label', 'title', 'placeholder'] as const

const USER_CONTENT_SELECTOR = [
  '[data-i18n-ignore]',
  '.lyrics-panel ol',
  '.dl-primary',
  '.dl-translation',
  '.dl-next',
  'code',
  'pre',
].join(', ')

const originalTextNodes = new WeakMap<Text, string>()
const lastAppliedText = new WeakMap<Text, string>()
const originalAttributes = new WeakMap<Element, Map<string, string>>()
const lastAppliedAttributes = new WeakMap<Element, Map<string, string>>()
const trackedTextNodes = new Set<Text>()
const trackedElements = new Set<Element>()

function isIgnoredElement(element: Element | null): boolean {
  if (!element) return false
  if (element.tagName === 'SCRIPT' || element.tagName === 'STYLE') return true
  return Boolean(element.closest(USER_CONTENT_SELECTOR))
}

function syncTextNode(node: Text, locale: LocaleCode) {
  if (isIgnoredElement(node.parentElement)) return
  let source = originalTextNodes.get(node)
  const current = node.nodeValue ?? ''
  const lastApplied = lastAppliedText.get(node)
  if (source === undefined) {
    source = current
    originalTextNodes.set(node, source)
  } else if (locale !== SOURCE_LOCALE && current !== lastApplied && current !== source) {
    // React replaced this text node with a fresh source string.
    source = current
    originalTextNodes.set(node, source)
  }

  const target = locale === SOURCE_LOCALE ? source : translateText(source, locale)
  lastAppliedText.set(node, target)
  if (target !== current) {
    node.nodeValue = target
    trackedTextNodes.add(node)
  }
}

function syncElementAttrs(element: Element, locale: LocaleCode) {
  if (isIgnoredElement(element)) return
  let attrMap = originalAttributes.get(element)
  let appliedMap = lastAppliedAttributes.get(element)
  for (const attr of TRANSLATABLE_ATTRS) {
    const current = element.getAttribute(attr)
    if (current === null) continue
    let source = attrMap?.get(attr)
    const lastApplied = appliedMap?.get(attr)
    if (source === undefined) {
      if (!attrMap) {
        attrMap = new Map<string, string>()
        originalAttributes.set(element, attrMap)
      }
      source = current
      attrMap.set(attr, source)
    } else if (locale !== SOURCE_LOCALE && current !== lastApplied && current !== source) {
      source = current
      attrMap!.set(attr, source)
    }
    const target = locale === SOURCE_LOCALE ? source : translateText(source, locale)
    if (!appliedMap) {
      appliedMap = new Map<string, string>()
      lastAppliedAttributes.set(element, appliedMap)
    }
    appliedMap.set(attr, target)
    if (target !== current) {
      element.setAttribute(attr, target)
      trackedElements.add(element)
    }
  }
}

function walkSubtree(root: Node, locale: LocaleCode) {
  if (root.nodeType === Node.TEXT_NODE) {
    syncTextNode(root as Text, locale)
    return
  }
  if (root.nodeType !== Node.ELEMENT_NODE) return
  const rootEl = root as Element
  if (isIgnoredElement(rootEl)) return
  syncElementAttrs(rootEl, locale)

  const walker = document.createTreeWalker(rootEl, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT)
  let node = walker.nextNode()
  while (node) {
    if (node.nodeType === Node.TEXT_NODE) {
      syncTextNode(node as Text, locale)
    } else if (node.nodeType === Node.ELEMENT_NODE) {
      syncElementAttrs(node as Element, locale)
    }
    node = walker.nextNode()
  }
}

function restoreTrackedNodesToSource() {
  for (const node of trackedTextNodes) {
    if (!node.isConnected) continue
    const source = originalTextNodes.get(node)
    if (source !== undefined) {
      if (node.nodeValue !== source) {
        node.nodeValue = source
      }
      lastAppliedText.set(node, source)
    }
  }
  trackedTextNodes.clear()

  for (const el of trackedElements) {
    if (!el.isConnected) continue
    const map = originalAttributes.get(el)
    const appliedMap = lastAppliedAttributes.get(el)
    if (!map) continue
    for (const [attr, source] of map.entries()) {
      if (el.getAttribute(attr) !== source) {
        el.setAttribute(attr, source)
      }
      appliedMap?.set(attr, source)
    }
  }
  trackedElements.clear()
}

export function LocaleBridge({ forcedLocale }: { forcedLocale?: LocaleCode } = {}) {
  const activeLocale = useLocale()
  const locale = forcedLocale ?? activeLocale

  useEffect(() => {
    if (forcedLocale !== undefined || !isTauri()) return
    void invoke('tray_labels_set', {
      labels: {
        hideWindow: translateText('隐藏主窗口', locale),
        showWindow: translateText('显示主窗口', locale),
        play: translateText('播放', locale),
        pause: translateText('暂停', locale),
        previous: translateText('上一首', locale),
        next: translateText('下一首', locale),
        lockDesktopLyrics: translateText('锁定桌面歌词', locale),
        unlockDesktopLyrics: translateText('解锁桌面歌词', locale),
        quit: translateText('退出 SpMusic', locale),
      },
    }).catch(() => undefined)
  }, [forcedLocale, locale])

  useEffect(() => {
    if (typeof document === 'undefined') return
    document.documentElement.lang = locale

    if (locale === SOURCE_LOCALE) {
      restoreTrackedNodesToSource()
      return
    }

    let applying = false
    const runSafely = (fn: () => void) => {
      applying = true
      try {
        fn()
      } finally {
        applying = false
      }
    }

    runSafely(() => walkSubtree(document.body, locale))

    const observer = new MutationObserver(mutations => {
      if (applying) return
      runSafely(() => {
        for (const mutation of mutations) {
          if (mutation.type === 'characterData' && mutation.target.nodeType === Node.TEXT_NODE) {
            syncTextNode(mutation.target as Text, locale)
          } else if (mutation.type === 'attributes' && mutation.target.nodeType === Node.ELEMENT_NODE) {
            syncElementAttrs(mutation.target as Element, locale)
          } else if (mutation.type === 'childList') {
            for (const added of mutation.addedNodes) {
              walkSubtree(added, locale)
            }
          }
        }
      })
    })

    observer.observe(document.body, {
      subtree: true,
      childList: true,
      characterData: true,
      attributes: true,
      attributeFilter: [...TRANSLATABLE_ATTRS],
    })

    return () => {
      observer.disconnect()
    }
  }, [locale])

  return null
}
