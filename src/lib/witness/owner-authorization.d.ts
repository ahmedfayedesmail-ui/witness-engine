import crypto from "node:crypto";

export const OWNER_AUTH_SCHEMA: "witness-owner-authorization.v1";
export const OWNER_AUTH_AUDIENCE: "witness-authority";
export const OWNER_AUTH_EXIT_CODE: 14;
export const DEFAULT_OWNER_AUTH_TTL_SECONDS: number;
export const MAX_OWNER_AUTH_TTL_SECONDS: number;
export const OWNER_AUTH_SCOPES: ReadonlyArray<string>;

export interface OwnerAuthPayload {
  grantId: string;
  subject: string;
  audience: string;
  issuedAt: string;
  expiresAt: string;
  scopes: string[];
  nonce: string;
}

export interface OwnerAuthEnvelope {
  schema: string;
  kid: string;
  payload: OwnerAuthPayload;
  signature: string;
}

export interface VerifiedOwnerAuthorization {
  valid: true;
  schema: string;
  subject: string;
  grantId: string;
  kid: string;
  scopes: string[];
  nonce: string;
  expiresAt: string;
}

export interface VerifyOptions {
  publicKeys: string | Record<string, string>;
  requiredScopes?: string[];
  now?: Date;
  clockSkewSeconds?: number;
}

export interface CreateOptions {
  privateKey: string | crypto.KeyObject;
  kid: string;
  subject: string;
  scopes: string[];
  ttlSeconds?: number;
  now?: Date;
}

export interface LoadKeysOptions {
  filePath?: string | null;
  env?: NodeJS.ProcessEnv;
  kid?: string;
}

export function createOwnerAuthorizationSigningBytes(envelope: unknown): Buffer;
export function validateOwnerAuthorization(envelope: unknown): {
  schema: string;
  kid: string;
  signature: string;
  payload: OwnerAuthPayload;
};
export function verifyOwnerAuthorization(
  envelope: unknown,
  options: VerifyOptions
): VerifiedOwnerAuthorization;
export function createOwnerAuthorization(
  options: CreateOptions
): OwnerAuthEnvelope;
export function readOwnerAuthorization(filePath: string): Promise<unknown>;
export function loadOwnerPublicKeys(
  options?: LoadKeysOptions
): Promise<Record<string, string>>;
