/**
 * Classify an API/query error into a user-facing message.
 * Ported with Phase 4 marketing (MT `@/lib/api-error` did not exist
 * in EcoMate-Web); keeps the same `{ message }` shape callers use.
 */
export function classifyApiError(error: unknown): { message: string } {
  const fallback = 'Something went wrong. Please try again.'
  if (!error) return { message: fallback }
  const anyErr = error as {
    response?: { data?: { message?: unknown } }
    message?: unknown
  }
  const serverMessage = anyErr.response?.data?.message
  if (typeof serverMessage === 'string' && serverMessage.trim()) {
    return { message: serverMessage }
  }
  if (Array.isArray(serverMessage) && serverMessage.length > 0) {
    return { message: serverMessage.map(String).join(', ') }
  }
  if (typeof anyErr.message === 'string' && anyErr.message.trim()) {
    return { message: anyErr.message }
  }
  return { message: fallback }
}
