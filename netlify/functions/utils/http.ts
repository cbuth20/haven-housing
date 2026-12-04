/** Small response helpers shared by the partner portal functions. */

export function json(statusCode: number, body: unknown) {
  return {
    statusCode,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  }
}

export function preflight(methods: string) {
  return {
    statusCode: 200,
    headers: {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization',
      'Access-Control-Allow-Methods': `${methods}, OPTIONS`,
    },
    body: '',
  }
}

/** Maps a thrown error to a response: 400 for validation or bad JSON, otherwise 500. */
export function errorResponse(error: unknown, context: string) {
  const err = error as { name?: string; issues?: unknown }
  if (err?.name === 'ZodError') {
    return json(400, { message: 'Validation error', errors: err.issues })
  }
  if (err?.name === 'SyntaxError') {
    return json(400, { message: 'Invalid request body' })
  }
  console.error(`${context}:`, error)
  return json(500, { message: 'Internal server error' })
}
