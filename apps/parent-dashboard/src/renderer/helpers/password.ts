const COMMON_PASSWORDS = new Set([
  "password",
  "password1234",
  "letmein",
  "letmein123",
  "safeguard",
  "safeguardos",
  "administrator",
  "welcome",
  "welcome1234",
  "qwerty",
  "qwerty1234",
  "123456789012",
]);

export const PASSWORD_MIN_LENGTH = 12;

export function passwordIssues(password: string, username: string): string[] {
  const issues: string[] = [];
  if (password.length < PASSWORD_MIN_LENGTH) {
    issues.push(`Use at least ${PASSWORD_MIN_LENGTH} characters.`);
  }
  if (!/[A-Za-z]/.test(password)) {
    issues.push("Include at least one letter.");
  }
  if (!/\d/.test(password)) {
    issues.push("Include at least one number.");
  }
  if (username.trim().length >= 3 && password.toLowerCase().includes(username.trim().toLowerCase())) {
    issues.push("Don't include the parent username.");
  }
  if (COMMON_PASSWORDS.has(password.toLowerCase())) {
    issues.push("That password is too common.");
  }
  return issues;
}

export function passwordStrength(password: string): 0 | 1 | 2 | 3 | 4 {
  if (password.length === 0) return 0;
  let score = 0;
  if (password.length >= 8) score += 1;
  if (password.length >= PASSWORD_MIN_LENGTH) score += 1;
  if (/[A-Z]/.test(password) && /[a-z]/.test(password)) score += 1;
  if (/\d/.test(password) && /[^A-Za-z0-9]/.test(password)) score += 1;
  return Math.min(4, score) as 0 | 1 | 2 | 3 | 4;
}

export function strengthLabel(score: number): string {
  return ["Empty", "Weak", "Fair", "Good", "Strong"][score] ?? "Weak";
}
