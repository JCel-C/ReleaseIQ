export interface SecretRule { id: string; label: string; re: RegExp }
export interface SecretFinding { file: string; line: number; rule: string; label: string; excerpt: string }
export const RULES: SecretRule[];
export function scanText(file: string, text: string): SecretFinding[];
export function redact(s: string): string;
