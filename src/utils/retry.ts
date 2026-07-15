export interface RetryOptions {
  maxRetries?: number;
  initialDelayMs?: number;
  factor?: number;
}

export async function withRetry<T>(
  fn: () => Promise<T>,
  options: RetryOptions = {}
): Promise<T> {
  const maxRetries = options.maxRetries ?? 3;
  const initialDelayMs = options.initialDelayMs ?? 1000;
  const factor = options.factor ?? 2;

  let attempt = 0;
  while (true) {
    try {
      return await fn();
    } catch (err: any) {
      attempt++;
      if (attempt > maxRetries || !isRetryableError(err)) {
        throw err;
      }

      const delay = initialDelayMs * Math.pow(factor, attempt - 1);
      const jitter = Math.random() * 200; // Jitter up to 200ms
      const totalDelay = delay + jitter;

      console.warn(
        `Transient error encountered (Attempt ${attempt}/${maxRetries}): ${err.message}. Retrying in ${Math.round(
          totalDelay
        )}ms...`
      );

      await new Promise((resolve) => setTimeout(resolve, totalDelay));
    }
  }
}

function isRetryableError(error: any): boolean {
  const status = error.status || error.statusCode || error.response?.status;
  const code = error.code;

  // Rate limits (429), Server Errors (5xx), and Network timeouts/issues are retryable
  if (status === 429 || (status >= 500 && status < 600)) {
    return true;
  }

  // Network connection failures
  if (
    code === "ECONNRESET" ||
    code === "ETIMEDOUT" ||
    code === "ENOTFOUND" ||
    code === "ECONNREFUSED"
  ) {
    return true;
  }

  const message = (error.message || "").toLowerCase();
  if (
    message.includes("rate limit") ||
    message.includes("timeout") ||
    message.includes("try again") ||
    message.includes("overloaded")
  ) {
    return true;
  }

  return false;
}
