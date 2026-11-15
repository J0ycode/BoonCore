import { controlClass } from '@boon/ui'
import { ApiError } from './api.ts'

export const fieldClass = controlClass

export const errorMessage = (err: unknown, fallback = 'Something went wrong. Try again.') =>
  err instanceof ApiError ? err.message : fallback
