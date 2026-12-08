import { describe, it, expect } from 'vitest'
import { passwordProblem } from './password-rules'

describe('passwordProblem', () => {
  it('accepts 8+ characters with uppercase, lowercase and a number', () => {
    expect(passwordProblem('Abcdefg1')).toBeNull()
  })

  it('says what is missing', () => {
    expect(passwordProblem('Abc1')).toMatch(/at least 8/)
    expect(passwordProblem('abcdefg1')).toMatch(/uppercase/)
    expect(passwordProblem('ABCDEFG1')).toMatch(/lowercase/)
    expect(passwordProblem('Abcdefgh')).toMatch(/number/)
  })
})
