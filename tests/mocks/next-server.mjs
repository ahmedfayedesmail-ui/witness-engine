/**
 * Minimal NextRequest / NextResponse mock for testing route handlers
 * without a full Next.js runtime.
 *
 * NextRequest wraps a Web Request so route handlers can call .json() on it.
 * NextResponse wraps a Web Response and adds .json() factory.
 */

export class NextRequest {
  constructor(url, init = {}) {
    this._url = url;
    this._method = init.method ?? "GET";
    this._headers = new Headers(init.headers ?? {});
    this._body = init.body ?? null;
    // Test IP override for rate limit isolation
    if (init.__testIpOverride) {
      this.__testIpOverride = init.__testIpOverride;
    }
  }

  get url() { return this._url; }
  get method() { return this._method; }
  get headers() { return this._headers; }

  async json() {
    if (typeof this._body === "string") {
      return JSON.parse(this._body);
    }
    return this._body;
  }

  async text() {
    return typeof this._body === "string" ? this._body : JSON.stringify(this._body);
  }
}

export class NextResponse {
  constructor(body, init = {}) {
    this._body = body;
    this.status = init.status ?? 200;
    this.headers = new Headers(init.headers ?? {});
  }

  async json() {
    if (typeof this._body === "string") {
      return JSON.parse(this._body);
    }
    return this._body;
  }

  static json(data, init = {}) {
    const res = new NextResponse(JSON.stringify(data), {
      ...init,
      headers: { "content-type": "application/json", ...(init.headers ?? {}) },
    });
    // Store parsed form for easy retrieval in tests
    res._parsed = data;
    return res;
  }
}

const nextServerExports = { NextRequest, NextResponse };
export default nextServerExports;
