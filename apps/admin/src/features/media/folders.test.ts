import { describe, it, expect } from 'vitest'
import {
  normalizeFolderPath,
  folderError,
  categoryOfFolder,
  storageDisplayPath,
  folderCrumbs,
  folderChildren,
  type MediaFolderNode,
} from './folders'

describe('normalizeFolderPath', () => {
  it('roots, nesting ≤5, reserved/traversal rejected', () => {
    expect(normalizeFolderPath('')).toBe('')
    expect(normalizeFolderPath('products/summer-sale')).toBe('products/summer-sale')
    expect(normalizeFolderPath('a/b/c/d/e')).toBe('a/b/c/d/e')
    expect(normalizeFolderPath('a/b/c/d/e/f')).toBeNull()
    expect(normalizeFolderPath('../x')).toBeNull()
    expect(normalizeFolderPath('uploads/x')).toBeNull()
    expect(folderError('')).toBe('Enter a folder name')
    expect(folderError('products')).toBeNull()
  })

  it('folderError: empty-ish names vs invalid vs valid', () => {
    for (const empty of ['', '   ', '/', '///', '\\', null, undefined, 42]) {
      expect(folderError(empty)).toBe('Enter a folder name')
    }
    const guidance =
      'Use letters, numbers, spaces, "-" and "_", up to 5 levels deep'
    for (const invalid of [
      '../x',
      'uploads/x',
      'a/b/c/d/e/f',
      'bad!',
      '-leading',
      'trailing.',
      'x'.repeat(65),
    ]) {
      expect(folderError(invalid)).toBe(guidance)
    }
    for (const valid of ['products', 'Summer Sale', 'a/b_c-d.e', '2026']) {
      expect(folderError(valid)).toBeNull()
    }
  })
})

describe('helpers', () => {
  it('category, crumbs, display path', () => {
    expect(categoryOfFolder('inbox/voice')).toBe('inbox')
    expect(categoryOfFolder('custom')).toBe('general')
    expect(folderCrumbs('a/b')).toEqual([
      { label: 'a', path: 'a' },
      { label: 'b', path: 'a/b' },
    ])
    expect(storageDisplayPath('/api/files?key=a%2Fb.jpg')).toBe('a/b.jpg')
    expect(storageDisplayPath('/uploads/a.jpg')).toBe('a.jpg')
  })

  it('children: built-in roots first', () => {
    const node = (path: string, builtin: boolean): MediaFolderNode => ({
      path,
      name: path,
      parent: '',
      depth: 1,
      builtin,
      fileCount: 0,
      totalCount: 0,
    })
    const kids = folderChildren(
      [node('zebra', false), node('products', true), node('apple', false)],
      '',
    )
    expect(kids.map((k) => k.path)).toEqual(['products', 'apple', 'zebra'])
  })
})
