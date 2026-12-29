import "reflect-metadata";
import { normalizeRouteAuth, type RouteAuthConfig, type RouteAuthInput } from "./auth/middleware.ts";

export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

export interface RouteDefinition {
  path: string;
  method: HttpMethod;
  methodName: string;
  auth: RouteAuthConfig;
  params?: string[];  // e.g., ['id'] for path '/users/:id'
}

export type RouteHandler = (req: Request, params?: Record<string, string>) => Response | Promise<Response>;

export interface ControllerInstance {
  [methodName: string]: RouteHandler;
}

export type ControllerClass<TInstance extends ControllerInstance = ControllerInstance> = new () => TInstance;

// Utility to extract path parameters
export function extractPathParams(pattern: string, actualPath: string): Record<string, string> | null {
  const patternRegex = pathToRegex(pattern);
  const match = actualPath.match(patternRegex.regex);
  if (!match) return null;

  const params: Record<string, string> = {};
  patternRegex.params.forEach((param, index) => {
    const rawValue = match[index + 1];
    if (rawValue !== undefined) {
      try {
        params[param] = decodeURIComponent(rawValue);
      } catch {
        params[param] = rawValue;
      }
    }
  });
  return params;
}

// Convert path pattern like '/users/:id' to regex
function pathToRegex(pattern: string): { regex: RegExp; params: string[] } {
  const params: string[] = [];
  const regexPattern = pattern
    .replace(/\//g, '\\/')
    .replace(/:(\w+)/g, (_, paramName) => {
      params.push(paramName);
      return '([^\\/]+)';
    });
  return {
    regex: new RegExp(`^${regexPattern}$`),
    params
  };
}

// Extract parameter names from path like '/users/:id/posts/:postId' -> ['id', 'postId']
function extractParamNames(path: string): string[] {
  const matches = path.match(/:(\w+)/g);
  return matches ? matches.map(m => m.slice(1)) : [];
}

function resolveMethodFunction(target: Object, propertyKey?: string | symbol, descriptor?: PropertyDescriptor): Function | null {
  if (descriptor && typeof descriptor.value === 'function') {
    return descriptor.value;
  }
  if (typeof target === 'function') {
    return target;
  }
  if (propertyKey && typeof (target as Record<string | symbol, unknown>)[propertyKey] === 'function') {
    return (target as Record<string | symbol, Function>)[propertyKey] ?? null;
  }
  return null;
}

// Controller Class Decorator
export function Controller<Base extends ControllerInstance = ControllerInstance>(basePath: string) {
  return <T extends new (...args: unknown[]) => unknown>(target: T): T & (new (...args: unknown[]) => InstanceType<T> & Base) => {
    Reflect.defineMetadata("basePath", basePath, target);

    // Gather all routes from class prototype methods
    const proto = target.prototype;
    const routes: RouteDefinition[] = [];

    if (proto) {
      const propertyNames = Object.getOwnPropertyNames(proto);
      for (const key of propertyNames) {
        if (key === 'constructor') continue;
        const descriptor = Object.getOwnPropertyDescriptor(proto, key);
        if (descriptor && typeof descriptor.value === 'function') {
          const methodFn = descriptor.value;
          const routeMeta = Reflect.getMetadata("route", methodFn) as {
            path: string;
            method: HttpMethod;
            auth: RouteAuthConfig;
            params?: string[];
          } | undefined;
          const overrideAuth = Reflect.getMetadata("routeAuth", methodFn) as RouteAuthConfig | undefined;

          if (routeMeta) {
            routes.push({
              path: routeMeta.path,
              method: routeMeta.method,
              methodName: key,
              auth: overrideAuth ?? routeMeta.auth,
              params: routeMeta.params,
            });
          }
        }
      }
    }

    Reflect.defineMetadata("routes", routes, target);
    return target as unknown as T & (new (...args: unknown[]) => InstanceType<T> & Base);
  };
}

// Helper factory for HTTP methods (secure by default: requires authentication unless { public: true })
function createRouteDecorator(method: HttpMethod) {
  return (path: string, auth?: RouteAuthInput): MethodDecorator => {
    return (target: Object, propertyKey?: string | symbol, descriptor?: PropertyDescriptor) => {
      const methodFn = resolveMethodFunction(target, propertyKey, descriptor);
      if (methodFn) {
        const params = extractParamNames(path);
        Reflect.defineMetadata(
          "route",
          { path, method, auth: normalizeRouteAuth(auth), params },
          methodFn
        );
      }
    };
  };
}

/**
 * Explicit permission decorator for routes.
 * Example: @RequirePermission("items:write") or @RequirePermission(["items:write", "menu:write"], "any")
 */
export function RequirePermission(
  permissions: string | string[],
  mode: "all" | "any" = "all"
): MethodDecorator {
  const list = Array.isArray(permissions) ? permissions : [permissions];
  return (target: Object, propertyKey?: string | symbol, descriptor?: PropertyDescriptor) => {
    const methodFn = resolveMethodFunction(target, propertyKey, descriptor);
    if (methodFn) {
      Reflect.defineMetadata(
        "routeAuth",
        normalizeRouteAuth({ permissions: list, mode }),
        methodFn
      );
    }
  };
}

/**
 * Explicitly marks a route as publicly accessible without authentication.
 */
export function Public(): MethodDecorator {
  return (target: Object, propertyKey?: string | symbol, descriptor?: PropertyDescriptor) => {
    const methodFn = resolveMethodFunction(target, propertyKey, descriptor);
    if (methodFn) {
      Reflect.defineMetadata("routeAuth", normalizeRouteAuth({ public: true }), methodFn);
    }
  };
}

export const Get = createRouteDecorator('GET');
export const Post = createRouteDecorator('POST');
export const Put = createRouteDecorator('PUT');
export const Patch = createRouteDecorator('PATCH');
export const Delete = createRouteDecorator('DELETE');
