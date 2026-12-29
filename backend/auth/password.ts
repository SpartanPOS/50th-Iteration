import { randomBytes, scrypt as scryptCallback, timingSafeEqual } from "crypto";

const SCRYPT_N = 16384; // 2^14
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const KEY_LEN = 64;
const SALT_LEN = 16;

export const PASSWORD_MIN_LENGTH = 8;
export const PASSWORD_MAX_LENGTH = 128;

function scryptAsync(
    password: string,
    salt: Buffer,
    keyLen: number,
    options: { N: number; r: number; p: number; maxmem: number }
): Promise<Buffer> {
    return new Promise((resolve, reject) => {
        scryptCallback(password, salt, keyLen, options, (err, derivedKey) => {
            if (err) reject(err);
            else resolve(derivedKey);
        });
    });
}

export interface PasswordValidationResult {
    valid: boolean;
    errors: string[];
}

export function validatePasswordStrength(password: string): PasswordValidationResult {
    const errors: string[] = [];
    if (typeof password !== "string") {
        return { valid: false, errors: ["Password must be a string"] };
    }
    if (password.length < PASSWORD_MIN_LENGTH) {
        errors.push(`Password must be at least ${PASSWORD_MIN_LENGTH} characters long`);
    }
    if (password.length > PASSWORD_MAX_LENGTH) {
        errors.push(`Password must not exceed ${PASSWORD_MAX_LENGTH} characters`);
    }
    if (!/[a-z]/.test(password)) {
        errors.push("Password must contain at least one lowercase letter");
    }
    if (!/[A-Z]/.test(password)) {
        errors.push("Password must contain at least one uppercase letter");
    }
    if (!/[0-9]/.test(password)) {
        errors.push("Password must contain at least one digit");
    }
    return { valid: errors.length === 0, errors };
}

/**
 * Hashes a password with per-password random 128-bit salt using scrypt (RFC 7914).
 * Output format: scrypt$<N>$<r>$<p>$<salt_base64>$<hash_base64>
 */
export async function hashPassword(password: string): Promise<string> {
    if (typeof password !== "string" || password.length === 0) {
        throw new Error("Password must be a non-empty string");
    }
    if (password.length > PASSWORD_MAX_LENGTH) {
        throw new Error(`Password must not exceed ${PASSWORD_MAX_LENGTH} characters`);
    }

    const salt = randomBytes(SALT_LEN);
    const derivedKey = await scryptAsync(password, salt, KEY_LEN, {
        N: SCRYPT_N,
        r: SCRYPT_R,
        p: SCRYPT_P,
        maxmem: 64 * 1024 * 1024,
    });

    return `scrypt$${SCRYPT_N}$${SCRYPT_R}$${SCRYPT_P}$${salt.toString("base64")}$${derivedKey.toString("base64")}`;
}

/**
 * Constant-time password verification against a stored scrypt hash.
 */
export async function verifyPassword(password: string, storedHash: string): Promise<boolean> {
    if (typeof password !== "string" || typeof storedHash !== "string") {
        return false;
    }
    if (password.length === 0 || password.length > PASSWORD_MAX_LENGTH) {
        return false;
    }

    const parts = storedHash.split("$");
    if (parts.length !== 6 || parts[0] !== "scrypt") {
        return false;
    }

    const n = Number(parts[1]);
    const r = Number(parts[2]);
    const p = Number(parts[3]);
    const saltB64 = parts[4];
    const hashB64 = parts[5];

    if (
        !Number.isInteger(n) || n < 1024 || n > 1048576 ||
        !Number.isInteger(r) || r < 1 || r > 64 ||
        !Number.isInteger(p) || p < 1 || p > 16 ||
        !saltB64 || !hashB64
    ) {
        return false;
    }

    try {
        const salt = Buffer.from(saltB64, "base64");
        const expectedHash = Buffer.from(hashB64, "base64");
        if (salt.length < 8 || expectedHash.length < 16) {
            return false;
        }

        const derivedKey = await scryptAsync(password, salt, expectedHash.length, {
            N: n,
            r,
            p,
            maxmem: 64 * 1024 * 1024,
        });

        if (derivedKey.length !== expectedHash.length) {
            return false;
        }

        return timingSafeEqual(derivedKey, expectedHash);
    } catch {
        return false;
    }
}

// Precomputed dummy scrypt hash used when a username does not exist to prevent timing-based user enumeration.
const DUMMY_HASH =
    "scrypt$16384$8$1$AAAAAAAAAAAAAAAAAAAAAA==$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA==";

export async function verifyPasswordDummy(password: string): Promise<void> {
    await verifyPassword(password || "dummy-password", DUMMY_HASH);
}
