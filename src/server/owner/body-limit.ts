/**
 * Read and validate request body with strict size limit.
 * Streams body to enforce maximum size before buffering.
 *
 * Security:
 * - Rejects Content-Length > maxBytes immediately (before reading stream)
 * - Counts actual bytes during streaming
 * - Cancels stream and rejects once limit exceeded
 * - Parses JSON only after complete body validated
 * - UTF-8 decoding with fatal flag (rejects invalid sequences)
 *
 * @param req Request object
 * @param maxBytes Maximum allowed body size in bytes (default 65536 = 64 KB)
 * @returns Parsed JSON body
 * @throws Error with specific error codes for different failure modes
 */
export async function readLimitedJsonBody<T>(
  req: Request,
  maxBytes: number = 65536
): Promise<T> {
  // 1. Fast rejection: check Content-Length header first
  const contentLength = req.headers.get('content-length');
  if (contentLength) {
    // Strict validation: must be decimal digits only
    if (!/^\d+$/.test(contentLength)) {
      const error = new Error('INVALID_CONTENT_LENGTH');
      (error as any).code = 'INVALID_CONTENT_LENGTH';
      throw error;
    }

    const declared = parseInt(contentLength, 10);
    // Reject negative, zero, or oversized values
    // Also reject values exceeding Number.MAX_SAFE_INTEGER
    if (declared < 0 || declared > maxBytes || !Number.isSafeInteger(declared)) {
      const error = new Error('BODY_TOO_LARGE');
      (error as any).code = 'BODY_TOO_LARGE';
      throw error;
    }
  }

  // 2. Get request body stream
  const body = req.body;
  if (!body) {
    const error = new Error('BODY_MISSING');
    (error as any).code = 'BODY_MISSING';
    throw error;
  }

  // 3. Stream body and count actual bytes
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();

      if (done) break;

      totalBytes += value.byteLength;

      // Enforce limit during streaming (before buffering entire body)
      if (totalBytes > maxBytes) {
        // Cancel stream to prevent further reading
        await reader.cancel('Body exceeds maximum allowed size');
        const error = new Error('BODY_TOO_LARGE');
        (error as any).code = 'BODY_TOO_LARGE';
        throw error;
      }

      chunks.push(value);
    }
  } finally {
    // Always release reader lock
    reader.releaseLock();
  }

  // 4. Concatenate chunks into single Uint8Array
  const totalLength = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
  const bodyBytes = new Uint8Array(totalLength);
  let offset = 0;
  for (const chunk of chunks) {
    bodyBytes.set(chunk, offset);
    offset += chunk.length;
  }

  // 5. Decode UTF-8 (fatal: true rejects invalid sequences)
  let bodyText: string;
  try {
    bodyText = new TextDecoder('utf-8', { fatal: true }).decode(bodyBytes);
  } catch {
    const error = new Error('INVALID_UTF8');
    (error as any).code = 'INVALID_UTF8';
    throw error;
  }

  // 6. Parse JSON (only after complete body validated)
  try {
    return JSON.parse(bodyText) as T;
  } catch {
    const error = new Error('JSON_INVALID');
    (error as any).code = 'JSON_INVALID';
    throw error;
  }
}
