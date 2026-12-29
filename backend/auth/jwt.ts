import { randomBytes, randomUUID } from "crypto";

const MIN_SECRET_LENGTH = 32;
const DEFAULT_TTL_SECONDS = 3600; // 1 hour
const MAX_TTL_SECONDS = 86400; // 24 hours
const CLOCK_SKEW_SECONDS = 30;

export const JWT_ISSUER = process.env.JWT_ISSUER || "pos-backend";
export const JWT_AUDIENCE = process.env.JWT_AUDIENCE || "pos-api";

let cachedEphemeralSecret: string | null = null;
let warnedAboutEphemeralSecret = false;

function resolveJwtSecret(explicitSecret?: string): string {
    const secret = explicitSecret ?? process.env.JWT_SECRET;
    const isProd = process.env.NODE_ENV === "production";

    if (secret) {
        if (secret.length < MIN_SECRET_LENGTH) {
            throw new Error(
                `JWT_SECRET must be at least ${MIN_SECRET_LENGTH} characters long`
            );
        }
        return secret;
    }

    if (isProd) {
        throw new Error(
            "FATAL: JWT_SECRET environment variable must be set in production (minimum 32 characters)"
        );
    }

    if (!cachedEphemeralSecret) {
        cachedEphemeralSecret = randomBytes(48).toString("base64url");
        if (!warnedAboutEphemeralSecret && process.env.NODE_ENV !== "test" && process.env.BUN_ENV !== "test") {
            warnedAboutEphemeralSecret = true;
            console.warn(
                "[Auth Warning] JWT_SECRET is not set. Using an ephemeral random secret for this process; tokens will not survive restarts."
            );
        }
    }

    return cachedEphemeralSecret;
}

function base64urlEncodeBytes(bytes: Uint8Array): string {
    return Buffer.from(bytes).toString("base64url");
}

function base64urlEncodeString(str: string): string {
    return Buffer.from(str, "utf8").toString("base64url");
}

function base64urlDecodeToBytes(str: string): Uint8Array<ArrayBuffer> {
    if (!/^[A-Za-z0-9_-]+$/.test(str)) {
        throw new Error("Invalid base64url encoding");
    }
    const buf = Buffer.from(str, "base64url");
    const copy = new Uint8Array(new ArrayBuffer(buf.length));
    copy.set(buf);
    return copy;
}

function base64urlDecodeToString(str: string): string {
    return Buffer.from(base64urlDecodeToBytes(str)).toString("utf8");
}

async function importHmacKey(secret: string, usages: KeyUsage[]): Promise<CryptoKey> {
    return crypto.subtle.importKey(
        "raw",
        new TextEncoder().encode(secret),
        { name: "HMAC", hash: "SHA-256" },
        false,
        usages
    );
}

export interface JWTPayload {
    sub: string;
    username: string;
    jti: string;
    ver: number;
    iat: number;
    exp: number;
    nbf?: number;
    iss: string;
    aud: string;
}

export interface SignJWTOptions {
    sub: string;
    username: string;
    ver: number;
    ttlSeconds?: number;
    jti?: string;
    secret?: string;
    iss?: string;
    aud?: string;
}

export interface SignedTokenResult {
    token: string;
    payload: JWTPayload;
    expiresAt: string;
}

export async function signJWT(options: SignJWTOptions): Promise<SignedTokenResult> {
    const secret = resolveJwtSecret(options.secret);
    const now = Math.floor(Date.now() / 1000);
    const requestedTtl = options.ttlSeconds ?? Number(process.env.JWT_TTL_SECONDS || DEFAULT_TTL_SECONDS);
    const ttl = Math.max(60, Math.min(Number.isFinite(requestedTtl) ? requestedTtl : DEFAULT_TTL_SECONDS, MAX_TTL_SECONDS));

    const payload: JWTPayload = {
        sub: String(options.sub),
        username: options.username,
        jti: options.jti ?? randomUUID(),
        ver: options.ver,
        iat: now,
        exp: now + ttl,
        iss: options.iss ?? JWT_ISSUER,
        aud: options.aud ?? JWT_AUDIENCE,
    };

    const header = { alg: "HS256", typ: "JWT" };
    const encodedHeader = base64urlEncodeString(JSON.stringify(header));
    const encodedPayload = base64urlEncodeString(JSON.stringify(payload));
    const signingInput = `${encodedHeader}.${encodedPayload}`;

    const key = await importHmacKey(secret, ["sign"]);
    const signatureBuffer = await crypto.subtle.sign(
        "HMAC",
        key,
        new TextEncoder().encode(signingInput)
    );
    const encodedSignature = base64urlEncodeBytes(new Uint8Array(signatureBuffer));

    return {
        token: `${signingInput}.${encodedSignature}`,
        payload,
        expiresAt: new Date(payload.exp * 1000).toISOString(),
    };
}

export interface VerifyJWTOptions {
    secret?: string;
    expectedIssuer?: string;
    expectedAudience?: string;
    nowSeconds?: number;
}

export async function verifyJWT(
    token: string,
    options: VerifyJWTOptions = {}
): Promise<JWTPayload | null> {
    if (typeof token !== "string" || token.length === 0 || token.length > 8192) {
        return null;
    }

    try {
        const secret = resolveJwtSecret(options.secret);
        const parts = token.split(".");
        if (parts.length !== 3) {
            return null;
        }

        const [headerPart, payloadPart, signaturePart] = parts;
        if (!headerPart || !payloadPart || !signaturePart) {
            return null;
        }

        // 1. Validate header strictly (prevents alg:none and algorithm confusion attacks)
        const header = JSON.parse(base64urlDecodeToString(headerPart)) as Record<string, unknown>;
        if (!header || typeof header !== "object" || header.alg !== "HS256" || header.typ !== "JWT") {
            return null;
        }

        // 2. Constant-time cryptographic HMAC-SHA256 verification via Web Crypto subtle.verify
        const signatureBytes = base64urlDecodeToBytes(signaturePart);
        const key = await importHmacKey(secret, ["verify"]);
        const isValidSignature = await crypto.subtle.verify(
            "HMAC",
            key,
            signatureBytes,
            new TextEncoder().encode(`${headerPart}.${payloadPart}`)
        );
        if (!isValidSignature) {
            return null;
        }

        // 3. Validate mandatory payload claims
        const payload = JSON.parse(base64urlDecodeToString(payloadPart)) as Partial<JWTPayload>;
        if (!payload || typeof payload !== "object") {
            return null;
        }

        if (
            typeof payload.sub !== "string" || payload.sub.length === 0 ||
            typeof payload.username !== "string" || payload.username.length === 0 ||
            typeof payload.jti !== "string" || payload.jti.length === 0 ||
            typeof payload.ver !== "number" || !Number.isInteger(payload.ver) || payload.ver < 0 ||
            typeof payload.iat !== "number" || !Number.isFinite(payload.iat) ||
            typeof payload.exp !== "number" || !Number.isFinite(payload.exp) ||
            typeof payload.iss !== "string" ||
            typeof payload.aud !== "string"
        ) {
            return null;
        }

        const expectedIssuer = options.expectedIssuer ?? JWT_ISSUER;
        const expectedAudience = options.expectedAudience ?? JWT_AUDIENCE;
        if (payload.iss !== expectedIssuer || payload.aud !== expectedAudience) {
            return null;
        }

        const now = options.nowSeconds ?? Math.floor(Date.now() / 1000);
        if (now >= payload.exp) {
            return null;
        }
        if (payload.iat > now + CLOCK_SKEW_SECONDS) {
            return null;
        }
        if (payload.nbf !== undefined) {
            if (typeof payload.nbf !== "number" || !Number.isFinite(payload.nbf) || now + CLOCK_SKEW_SECONDS < payload.nbf) {
                return null;
            }
        }

        return payload as JWTPayload;
    } catch {
        return null;
    }
}
