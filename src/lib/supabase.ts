import { createClient } from '@supabase/supabase-js'

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined
const key = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined
export const configured = !!url && !!key
// Clé publique uniquement : toutes les protections sont appliquées par la base (RLS + triggers).
export const supabase = createClient(url ?? 'http://localhost', key ?? 'missing')

/** Lève une erreur lisible si la requête Supabase échoue. */
export async function q<T>(p: PromiseLike<{ data: T; error: { message: string } | null }>): Promise<T> {
  const { data, error } = await p
  if (error) throw new Error(translate(error.message))
  return data
}
function translate(m: string) {
  if (/Failed to fetch|NetworkError/i.test(m)) return 'Connexion impossible. Vérifiez votre accès Internet.'
  if (/row-level security/i.test(m)) return 'Action non autorisée pour votre rôle.'
  if (/Invalid login credentials/i.test(m)) return 'Email ou mot de passe incorrect.'
  return m
}
