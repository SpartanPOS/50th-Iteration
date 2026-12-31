import type { uuid } from "zod/v4/mini";
import * as template from "./spartan_modules/__template__"

interface Feature {
    UUID: string,
    name: string
    description?: string
    enabled?: boolean
    version: string
    type: string
    exports: Record<string, any>
}

export const loaded_features: Record<string, Feature> = {}

for (const mod of [template.features]) {
    for (const f of mod) {
        loaded_features[f.UUID] = f
    }
}


