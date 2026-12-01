import bcrypt from "bcryptjs";

// Each extra point doubles the work. 12 is the design's choice.
export const BCRYPT_COST = 12;

// Returns a bcrypt hash of the password, with a fresh random salt each time.
export async function hashPassword(plain: string): Promise<string> {
  return bcrypt.hash(plain, BCRYPT_COST);
}

// The bulk import's temporary passwords (spreadsheet import): 10 characters drawn at
// random from 32 (50 bits, lib/tempPassword.ts), changed at first sign-in, where the new
// password is hashed at BCRYPT_COST. A slow hash protects guessable passwords; these are
// not guessable, so a light cost keeps 300 students to about a second instead of minutes
// of one shared, free-plan CPU. Never use this for a password a person chose.
export const TEMP_PASSWORD_BCRYPT_COST = 6;

export async function hashTemporaryPassword(temporary: string): Promise<string> {
  return bcrypt.hash(temporary, TEMP_PASSWORD_BCRYPT_COST);
}

// True only when the password matches the hash (whatever cost it was made with).
export async function verifyPassword(plain: string, hash: string): Promise<boolean> {
  try {
    return await bcrypt.compare(plain, hash);
  } catch {
    return false;
  }
}