import { TokenType, type Token } from './tokens';

/**
 * Raised by `fail('message')` in a script (DSL_SPEC §6): the activity is
 * rejected and nothing persists. The message is user-facing, verbatim.
 */
export class FluxFailError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'FluxFailError';
  }
}

export class FluxSyntaxError extends Error {
  readonly line: number;
  readonly col: number;

  constructor(message: string, line: number, col: number) {
    super(`${message} (line ${line}, col ${col})`);
    this.name = 'FluxSyntaxError';
    this.line = line;
    this.col = col;
  }
}

/**
 * A syntax error, with a hint when a text before it runs over several lines: a
 * quote never closed runs on to the next one, so what is wrong may be there
 * rather than where the error landed (2026-12-29).
 */
export function syntaxError(message: string, line: number, col: number, before: Token[]): FluxSyntaxError {
  const lines = before
    .filter((t) => t.type === TokenType.String && t.raw.includes('\n') && (t.line < line || (t.line === line && t.col < col)))
    .map((t) => t.line);
  if (lines.length === 0) return new FluxSyntaxError(message, line, col);
  const hint = lines.length === 1
    ? `A text starting on line ${lines[0]} runs over several lines — is its quote closed?`
    : `Texts starting on lines ${lines.join(', ')} run over several lines — are their quotes closed?`;
  return new FluxSyntaxError(`${message}. ${hint}`, line, col);
}
