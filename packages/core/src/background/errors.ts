import type { Platform } from "@moonly-farm/shared/models";

export class AuthProbeSetupError extends Error {
  constructor(
    readonly platform: Platform,
    message: string,
  ) {
    super(message);
    this.name = "AuthProbeSetupError";
  }
}
