export const PASSWORD_RULE_HINT = '密码长度为 6–128 位，需包含大写字母、小写字母、数字、特殊符号中的至少两类'

// 与 core/src/models/auth-security.ts 的 validatePasswordStrength 保持一致。
export function validatePasswordStrength(pwd: string): string {
  if (pwd.length < 6)
    return '密码长度至少6位'
  if (pwd.length > 128)
    return '密码长度不能超过128位'
  let typeCount = 0
  if (/[a-z]/.test(pwd))
    typeCount++
  if (/[A-Z]/.test(pwd))
    typeCount++
  if (/\d/.test(pwd))
    typeCount++
  if (/[!@#$%^&*(),.?":{}|<>_\-+=[\]\\;'/`~]/.test(pwd))
    typeCount++
  if (typeCount < 2)
    return '密码必须包含大写字母、小写字母、数字、特殊符号中的至少两种'
  if (['password', '123456', 'qwerty', 'abc123', '111111', '000000'].includes(pwd.toLowerCase()))
    return '密码过于简单，请使用更复杂的密码'
  return ''
}
