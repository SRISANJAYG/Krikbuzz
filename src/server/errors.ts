export class HttpError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    cause?: unknown,
  ) {
    super(message, { cause });
  }
}
