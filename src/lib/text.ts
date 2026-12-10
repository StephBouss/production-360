// Comptage et limite de mots pour les descriptions, ajout du texte dicté.

const words = (s: string) => s.trim().split(/\s+/).filter(Boolean)

export const countWords = (s: string) => words(s).length

/** Garde au plus `max` mots ; le texte n'est pas modifié tant qu'il est sous la limite. */
export function limitWords(s: string, max: number): string {
  if (countWords(s) <= max) return s
  const re = /\S+/g
  let m: RegExpExecArray | null, n = 0, end = 0
  while ((m = re.exec(s)) && n < max) { n++; end = m.index + m[0].length }
  return s.slice(0, end)
}

/** Ajoute une phrase dictée au texte : espace de séparation, majuscule en début de phrase. */
export function appendDictation(current: string, spoken: string): string {
  const said = spoken.trim()
  if (!said) return current
  const base = current.replace(/\s+$/, '')
  const newSentence = base === '' || /[.!?…]$/.test(base)
  const part = newSentence ? said[0].toLocaleUpperCase('fr-FR') + said.slice(1) : said
  return base === '' ? part : `${base} ${part}`
}
