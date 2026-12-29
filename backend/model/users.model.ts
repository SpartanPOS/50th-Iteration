import { randomUUID } from "crypto";
import { getAuthStore } from "../auth/store.ts";
import { rbacService } from "../auth/rbac.service.ts";
import {
    evaluatePermission,
    normalizeIdentifier,
    normalizePermissions,
    type EffectivePermissions,
    type RoleRecord,
} from "../auth/permissions.ts";

const USER_INDEX_KEY = "auth:users:index";
const USER_ID_PREFIX = "auth:user:id:";
const USER_NAME_PREFIX = "auth:user:username:";

export interface PublicUser {
    id: string;
    username: string;
    email: string;
    roles: string[];
    directPermissions: string[];
    deniedPermissions: string[];
    isActive: boolean;
    createdAt: string;
    updatedAt: string;
    lastTouched: string;
    touchedBy: string | null;
}

export interface IUser {
    id: string;
    username: string;
    email: string;
    roles: string[];
    directPermissions: string[];
    deniedPermissions: string[];
    passwordHash: string;
    isActive: boolean;
    tokenVersion: number;
    createdAt: string;
    updatedAt: string;
    lastTouched: string;
    touchedBy: string | null;
}

export type Role = RoleRecord;

export class Roles {
    static async getRoles(): Promise<RoleRecord[]> {
        return rbacService.listRoles();
    }

    static async getRole(name: string): Promise<RoleRecord | null> {
        return rbacService.getRole(name);
    }

    static async loadRoles(): Promise<RoleRecord[]> {
        await rbacService.initialize();
        return rbacService.listRoles();
    }
}

export class User implements IUser {
    id: string;
    username: string;
    email: string;
    roles: string[];
    directPermissions: string[];
    deniedPermissions: string[];
    passwordHash: string;
    isActive: boolean;
    tokenVersion: number;
    createdAt: string;
    updatedAt: string;
    lastTouched: string;
    touchedBy: string | null;

    constructor(data: Partial<IUser> & { username: string; passwordHash: string; role?: string | RoleRecord }) {
        const now = new Date().toISOString();
        this.id = data.id ? String(data.id) : randomUUID();
        this.username = data.username.trim();
        this.email = (data.email ?? "").trim();

        // Support both `roles: string[]` and legacy `role: string | RoleRecord`
        if (Array.isArray(data.roles) && data.roles.length > 0) {
            this.roles = Array.from(new Set(data.roles.map(normalizeIdentifier)));
        } else if (typeof data.role === "string" && data.role.trim().length > 0) {
            this.roles = [normalizeIdentifier(data.role)];
        } else if (data.role && typeof data.role === "object" && "name" in data.role) {
            this.roles = [normalizeIdentifier(data.role.name)];
        } else {
            this.roles = ["cashier"];
        }

        this.directPermissions = normalizePermissions(data.directPermissions ?? []);
        this.deniedPermissions = normalizePermissions(data.deniedPermissions ?? []);
        this.passwordHash = data.passwordHash;
        this.isActive = data.isActive ?? true;
        this.tokenVersion = typeof data.tokenVersion === "number" ? data.tokenVersion : 1;
        this.createdAt = data.createdAt ? new Date(data.createdAt).toISOString() : now;
        this.updatedAt = data.updatedAt ? new Date(data.updatedAt).toISOString() : now;
        this.lastTouched = data.lastTouched ? new Date(data.lastTouched).toISOString() : now;
        this.touchedBy = data.touchedBy ?? null;
    }

    static fromRecord(raw: IUser): User {
        return new User(raw);
    }

    toRecord(): IUser {
        return {
            id: this.id,
            username: this.username,
            email: this.email,
            roles: [...this.roles],
            directPermissions: [...this.directPermissions],
            deniedPermissions: [...this.deniedPermissions],
            passwordHash: this.passwordHash,
            isActive: this.isActive,
            tokenVersion: this.tokenVersion,
            createdAt: this.createdAt,
            updatedAt: this.updatedAt,
            lastTouched: this.lastTouched,
            touchedBy: this.touchedBy,
        };
    }

    /**
     * Safe representation for API responses, logs, and Kafka events.
     * NEVER includes passwordHash or tokenVersion.
     */
    toPublicJSON(): PublicUser {
        return {
            id: this.id,
            username: this.username,
            email: this.email,
            roles: [...this.roles],
            directPermissions: [...this.directPermissions],
            deniedPermissions: [...this.deniedPermissions],
            isActive: this.isActive,
            createdAt: this.createdAt,
            updatedAt: this.updatedAt,
            lastTouched: this.lastTouched,
            touchedBy: this.touchedBy,
        };
    }

    /**
     * Prevents accidental serialization of passwordHash via JSON.stringify(user) or Response.json(user).
     */
    toJSON(): PublicUser {
        return this.toPublicJSON();
    }

    async save(): Promise<this> {
        const store = getAuthStore();
        const normalizedUsername = normalizeIdentifier(this.username);
        const existingIdForUsername = await store.get(`${USER_NAME_PREFIX}${normalizedUsername}`);
        if (existingIdForUsername && existingIdForUsername !== this.id) {
            throw new Error(`Username '${this.username}' is already taken`);
        }

        // If username changed on an existing user, remove the old username index entry
        const existingRaw = await store.get(`${USER_ID_PREFIX}${this.id}`);
        if (existingRaw) {
            try {
                const previous = JSON.parse(existingRaw) as IUser;
                const prevName = normalizeIdentifier(previous.username);
                if (prevName !== normalizedUsername) {
                    await store.del(`${USER_NAME_PREFIX}${prevName}`);
                }
            } catch {
                // Ignore parse error on previous value
            }
        }

        this.updatedAt = new Date().toISOString();
        this.lastTouched = this.updatedAt;

        await store.set(`${USER_ID_PREFIX}${this.id}`, JSON.stringify(this.toRecord()));
        await store.set(`${USER_NAME_PREFIX}${normalizedUsername}`, this.id);
        await store.sAdd(USER_INDEX_KEY, this.id);
        return this;
    }

    async delete(): Promise<void> {
        const store = getAuthStore();
        await store.del(`${USER_ID_PREFIX}${this.id}`);
        await store.del(`${USER_NAME_PREFIX}${normalizeIdentifier(this.username)}`);
        await store.sRem(USER_INDEX_KEY, this.id);
    }

    async getEffectivePermissions(): Promise<EffectivePermissions> {
        return rbacService.resolveEffectiveForUser(
            this.roles,
            this.directPermissions,
            this.deniedPermissions
        );
    }

    async hasPermission(requiredPermission: string): Promise<boolean> {
        if (!this.isActive) return false;
        const effective = await this.getEffectivePermissions();
        return evaluatePermission(effective, requiredPermission);
    }

    static async getById(id: string): Promise<User | null> {
        if (!id) return null;
        const raw = await getAuthStore().get(`${USER_ID_PREFIX}${id}`);
        if (!raw) return null;
        try {
            return User.fromRecord(JSON.parse(raw) as IUser);
        } catch {
            return null;
        }
    }

    static async getByUsername(username: string): Promise<User | null> {
        if (!username) return null;
        const normalized = normalizeIdentifier(username);
        const userId = await getAuthStore().get(`${USER_NAME_PREFIX}${normalized}`);
        if (!userId) return null;
        return User.getById(userId);
    }

    static async getAll(): Promise<User[]> {
        const store = getAuthStore();
        const ids = await store.sMembers(USER_INDEX_KEY);
        const users: User[] = [];
        for (const id of ids) {
            const user = await User.getById(id);
            if (user) {
                users.push(user);
            }
        }
        return users;
    }

    static async countActiveAdmins(): Promise<number> {
        const users = await User.getAll();
        return users.filter((u) => u.isActive && u.roles.includes("admin")).length;
    }
}
