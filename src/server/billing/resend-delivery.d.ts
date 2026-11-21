export const RESEND_LICENSE_DELIVERY_CONTRACT: "witness-resend-license-delivery.v1";

export interface ResendDeliveryMessage {
  deliveryId: string;
  to: string;
  subject: string;
  text: string;
  attachments?: Array<{
    filename: string;
    contentType: string;
    content: string;
  }>;
}

export interface ResendDeliveryResult {
  status: "sent";
  messageId: string;
}

export interface ResendLicenseDeliveryProvider {
  contract: "witness-resend-license-delivery.v1";
  send(message: ResendDeliveryMessage): Promise<ResendDeliveryResult>;
}

export interface CreateResendProviderOptions {
  apiKey: string;
  from: string;
  baseUrl?: string;
  fetchImpl?: typeof globalThis.fetch;
  timeoutMs?: number;
}

export interface CreateResendProviderFromEnvOptions {
  env?: NodeJS.ProcessEnv;
  baseUrl?: string;
  fetchImpl?: typeof globalThis.fetch;
  timeoutMs?: number;
}

export function createResendLicenseDeliveryProvider(
  options: CreateResendProviderOptions
): ResendLicenseDeliveryProvider;

export function createResendLicenseDeliveryProviderFromEnv(
  options?: CreateResendProviderFromEnvOptions
): ResendLicenseDeliveryProvider | null;
