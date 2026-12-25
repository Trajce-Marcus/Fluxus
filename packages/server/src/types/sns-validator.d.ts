// AWS's SNS message validator (github.com/aws/aws-js-sns-message-validator)
// ships no types; only what services/sns.ts uses.
declare module 'sns-validator' {
  class MessageValidator {
    constructor(hostPattern?: RegExp, encoding?: string);
    validate(message: string | Record<string, unknown>, cb: (err: Error | null, message?: Record<string, unknown>) => void): void;
  }
  export = MessageValidator;
}
