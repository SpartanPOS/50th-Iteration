import { describe, expect, test, beforeEach } from "bun:test";
import { hashPassword, validatePasswordStrength, verifyPassword } from "../password.ts";
import { signJWT, verifyJWT } from "../jwt.ts";
import { isTokenRevoked, revokeToken } from "../revocation.ts";
import { resetTestAuthStore } from "../store.ts";

describe("Password Hashing & Validation", () => {
    test("hashes passwords with unique per-password salts and verifies in constant time", async () => {
        const h1 = await hashPassword("Str0ngPass!2026");
        const h2 = await hashPassword("Str0ngPass!2026");

        expect(h1).toStartWith("scrypt$16384$8$1$");
        expect(h1).not.toBe(h2); // random salt per hash
        expect(await verifyPassword("Str0ngPass!2026", h1)).toBe(true);
        expect(await verifyPassword("Str0ngPass!2026", h2)).toBe(true);
        expect(await verifyPassword("WrongPass!2026", h1)).toBe(false);
        expect(await verifyPassword("", h1)).toBe(false);
        expect(await verifyPassword("Str0ngPass!2026", "not-a-valid-hash")).toBe(false);
    });

    test("enforces password strength policy", () => {
        expect(validatePasswordStrength("short1A").valid).toBe(false);
        expect(validatePasswordStrength("alllowercase1").valid).toBe(false);
        expect(validatePasswordStrength("ALLUPPERCASE1").valid).toBe(false);
        expect(validatePasswordStrength("NoDigitsHere").valid).toBe(false);
        expect(validatePasswordStrength("ValidPass1").valid).toBe(true);
    });
});

describe("Hardened JWT Signing, Verification, and Revocation", () => {
    const testSecret = "a-very-strong-test-jwt-secret-key-at-least-32-chars";

    beforeEach(() => {
        resetTestAuthStore();
    });

    test("signs and verifies valid HS256 JWT with mandatory claims", async () => {
        const signed = await signJWT({
            sub: "user-123",
            username: "alice",
            ver: 1,
            ttlSeconds: 300,
            secret: testSecret,
        });

        const payload = await verifyJWT(signed.token, { secret: testSecret });
        expect(payload).not.toBeNull();
        expect(payload?.sub).toBe("user-123");
        expect(payload?.username).toBe("alice");
        expect(payload?.ver).toBe(1);
        expect(typeof payload?.jti).toBe("string");
        expect(payload!.exp - payload!.iat).toBe(300);
    });

    test("rejects tampered signature, wrong secret, alg:none, wrong issuer/audience, and expired tokens", async () => {
        const signed = await signJWT({
            sub: "user-123",
            username: "alice",
            ver: 1,
            ttlSeconds: 120,
            secret: testSecret,
        });

        // Wrong secret
        expect(
            await verifyJWT(signed.token, {
                secret: "another-strong-secret-key-that-does-not-match-32",
            })
        ).toBeNull();

        // Tampered payload
        const [h, p, s] = signed.token.split(".");
        const tamperedPayload = Buffer.from(
            JSON.stringify({ ...JSON.parse(Buffer.from(p!, "base64url").toString()), sub: "admin" })
        ).toString("base64url");
        expect(await verifyJWT(`${h}.${tamperedPayload}.${s}`, { secret: testSecret })).toBeNull();

        // alg:none attack
        const algNoneHeader = Buffer.from(JSON.stringify({ alg: "none", typ: "JWT" })).toString("base64url");
        expect(await verifyJWT(`${algNoneHeader}.${p}.`, { secret: testSecret })).toBeNull();

        // Wrong issuer / audience
        expect(await verifyJWT(signed.token, { secret: testSecret, expectedIssuer: "evil" })).toBeNull();
        expect(await verifyJWT(signed.token, { secret: testSecret, expectedAudience: "evil" })).toBeNull();

        // Expired token
        expect(
            await verifyJWT(signed.token, {
                secret: testSecret,
                nowSeconds: signed.payload.exp + 1,
            })
        ).toBeNull();
    });

    test("rejects weak secrets (< 32 chars)", async () => {
        await expect(
            signJWT({
                sub: "u1",
                username: "alice",
                ver: 1,
                secret: "too-short",
            })
        ).rejects.toThrow("at least 32 characters");
    });

    test("supports JTI token revocation blocklist", async () => {
        const jti = "token-id-xyz";
        const futureExp = Math.floor(Date.now() / 1000) + 600;

        expect(await isTokenRevoked(jti)).toBe(false);
        await revokeToken(jti, futureExp);
        expect(await isTokenRevoked(jti)).toBe(true);
    });
});
