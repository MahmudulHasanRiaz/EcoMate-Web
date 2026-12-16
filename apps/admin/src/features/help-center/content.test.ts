import { describe, expect, it } from 'vitest'
import { getHelpContent } from './content'

const BANGLA = /[\u0980-\u09FF]/

describe('Help Center content language', () => {
  it('English mode shows English for every topic and chrome string', () => {
    const { chrome, topics, moreHelp } = getHelpContent('en')
    expect(chrome.heading).toBe('Help Center')
    for (const text of [
      chrome.heading,
      chrome.searchPlaceholder,
      chrome.searchAriaLabel,
      chrome.emptyMessage,
      ...moreHelp.map((item) => item.label),
    ]) {
      expect(text).not.toMatch(BANGLA)
    }
    expect(topics.length).toBeGreaterThan(0)
    for (const topic of topics) {
      expect(topic.title).not.toMatch(BANGLA)
      expect(topic.steps.length).toBeGreaterThan(0)
      for (const step of topic.steps) {
        expect(step.trim()).not.toBe('')
        expect(step).not.toMatch(BANGLA)
      }
      if (topic.link) expect(topic.link.label).not.toMatch(BANGLA)
    }
  })

  it('Bangla mode keeps the existing Bangla content', () => {
    const { chrome, topics, moreHelp } = getHelpContent('bn')
    expect(chrome.heading).toBe('হেল্প সেন্টার')
    expect(topics[0].title).toBe('অর্ডার ম্যানেজমেন্ট')
    for (const topic of topics) {
      expect(topic.title).toMatch(BANGLA)
      for (const step of topic.steps) expect(step).toMatch(BANGLA)
    }
    for (const item of moreHelp) expect(item.label).toMatch(BANGLA)
  })

  it('both languages cover the same topics, steps and links', () => {
    const en = getHelpContent('en')
    const bn = getHelpContent('bn')
    expect(en.topics.map((t) => t.id)).toEqual(bn.topics.map((t) => t.id))
    en.topics.forEach((topic, i) => {
      expect(topic.steps).toHaveLength(bn.topics[i].steps.length)
      expect(topic.keywords).toBe(bn.topics[i].keywords)
      expect(topic.link?.to).toBe(bn.topics[i].link?.to)
      expect(topic.title).not.toBe(bn.topics[i].title)
    })
    expect(en.moreHelp.map((item) => item.to)).toEqual(
      bn.moreHelp.map((item) => item.to),
    )
  })
})
