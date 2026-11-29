interface PasswordOverride { source: string; salt: string; hash: string }

export function createPasswordOverride(password: string, environmentPassword: string): PasswordOverride;
export function resolvePasswordOverride(raw: string | null, environmentPassword: string, legacySource: string): {
  credential: PasswordOverride | null;
  upgrade?: string;
};
