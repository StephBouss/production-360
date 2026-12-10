import { describe, it, expect } from 'vitest'
import { appendDictation, countWords, limitWords } from '../src/lib/text'

describe('description en mots', () => {
  it('compte les mots quels que soient les espaces', () => {
    expect(countWords('')).toBe(0)
    expect(countWords('  Affiche   4x3\npour  Noël ')).toBe(4)
  })
  it('limite à 100 mots sans toucher un texte plus court', () => {
    const court = 'Un texte court. '
    expect(limitWords(court, 100)).toBe(court)
    const long = Array.from({ length: 120 }, (_, i) => `m${i}`).join(' ')
    const cut = limitWords(long, 100)
    expect(countWords(cut)).toBe(100)
    expect(cut.endsWith('m99')).toBe(true)
  })
  it('ajoute la dictée avec une majuscule en début de phrase', () => {
    expect(appendDictation('', 'bannière pour le site')).toBe('Bannière pour le site')
    expect(appendDictation('Format carré.', 'livrer lundi')).toBe('Format carré. Livrer lundi')
    expect(appendDictation('Format carré', ' et vertical ')).toBe('Format carré et vertical')
    expect(appendDictation('Texte', '   ')).toBe('Texte')
  })
})
