import { test, expect, describe, beforeEach } from 'bun:test';
import { UserController } from '../../users.controller.ts';
import { User } from '../../../model/users.model.ts';
import { hashPassword } from '../../../auth/password.ts';
import { rbacService } from '../../../auth/rbac.service.ts';
import { resetTestAuthStore } from '../../../auth/store.ts';

describe('UserController', () => {
    let controller: UserController;

    beforeEach(async () => {
        resetTestAuthStore();
        rbacService.resetInitializationFlag();
        await rbacService.initialize();

        const passwordHash = await hashPassword('HashedPass123');
        await new User({
            id: 'user-1',
            username: 'admin',
            email: 'admin@example.com',
            roles: ['admin'],
            passwordHash,
            isActive: true,
        }).save();

        await new User({
            id: 'user-2',
            username: 'cashier',
            email: 'cashier@example.com',
            roles: ['cashier'],
            passwordHash,
            isActive: true,
        }).save();

        controller = new UserController();
    });

    test('login as admin succeeds and returns token without passwordHash', async () => {
        const req = new Request('http://localhost/users/auth/token', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ username: 'admin', password: 'HashedPass123' }),
        });
        const res = await controller.generateToken(req);
        expect(res.status).toBe(200);
        const body = (await res.json()) as {
            token: string;
            expiresAt: string;
            user: Record<string, unknown>;
            effectivePermissions: { allowed: string[] };
        };
        expect(typeof body.token).toBe('string');
        expect(typeof body.expiresAt).toBe('string');
        expect(body.user.username).toBe('admin');
        expect(body.user.passwordHash).toBeUndefined();
        expect(body.effectivePermissions.allowed).toContain('*');
    });

    test('login as cashier succeeds with cashier namespace permissions', async () => {
        const req = new Request('http://localhost/users/auth/token', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ username: 'cashier', password: 'HashedPass123' }),
        });
        const res = await controller.generateToken(req);
        expect(res.status).toBe(200);
        const body = (await res.json()) as {
            token: string;
            effectivePermissions: { allowed: string[] };
        };
        expect(body.effectivePermissions.allowed).toContain('items:read');
        expect(body.effectivePermissions.allowed).not.toContain('*');
    });

    test('generateToken fails when username or password is missing', async () => {
        const req = new Request('http://localhost/users/auth/token', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ foo: 'bar' }),
        });
        const res = await controller.generateToken(req);
        expect(res.status).toBe(400);
    });

    test('generateToken fails with invalid password', async () => {
        const req = new Request('http://localhost/users/auth/token', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ username: 'admin', password: 'WrongPassword1' }),
        });
        const res = await controller.generateToken(req);
        expect(res.status).toBe(401);
        const json = (await res.json()) as { error: string };
        expect(json.error).toContain('Invalid username or password');
    });

    test('verify resolves authenticated user from valid token and rejects tampered token', async () => {
        const loginReq = new Request('http://localhost/users/auth/token', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ username: 'admin', password: 'HashedPass123' }),
        });
        const { token } = (await (await controller.generateToken(loginReq)).json()) as { token: string };

        const verified = await controller.verify(token);
        expect(verified?.username).toBe('admin');

        const rejected = await controller.verify(token + 'tampered');
        expect(rejected).toBeNull();
    });
});
