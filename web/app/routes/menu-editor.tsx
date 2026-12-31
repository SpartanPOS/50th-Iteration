import React, { useEffect, useMemo, useState } from "react";
import { Link } from "react-router";
import { useAuth } from "~/context/auth";
import { useToast } from "~/context/toast";
import {
    fetchFeatureInstances,
    fetchFeatureManifests,
    formatCatalogPriceLabel,
    getAuthHeaders,
    isFeatureRef,
    parseFeatureRef,
    type FeatureInstance,
    type FeatureManifest,
    type ItemPrice,
} from "~/features";

interface CatalogItemRow {
    id: string;
    name: string;
    price: ItemPrice;
    category?: string | { id: string; name?: string };
    sku?: string;
    description?: string;
}

interface CategoryOption {
    id: string;
    name: string;
}

interface ItemFormState {
    id?: string;
    name: string;
    category: string;
    sku: string;
    description: string;
    price: ItemPrice;
}

function getCategoryValue(category?: string | { id: string; name?: string }): string {
    if (!category) return "";
    return typeof category === "string" ? category : category.id ?? category.name ?? "";
}

export default function MenuEditor() {
    const { token, can } = useAuth();
    const { pushToast } = useToast();

    const [menuItems, setMenuItems] = useState<CatalogItemRow[]>([]);
    const [categories, setCategories] = useState<CategoryOption[]>([]);
    const [priceManifests, setPriceManifests] = useState<FeatureManifest[]>([]);
    const [priceInstances, setPriceInstances] = useState<FeatureInstance[]>([]);
    const [searchQuery, setSearchQuery] = useState("");
    const [editingField, setEditingField] = useState<ItemFormState | null>(null);
    const [isCreating, setIsCreating] = useState(false);
    const [saving, setSaving] = useState(false);

    const canWrite = can("items:write");
    const canDelete = can("items:delete");

    const featureCache = useMemo(
        () => ({ manifests: priceManifests, instances: priceInstances }),
        [priceManifests, priceInstances]
    );

    const priceFeatureOptions = useMemo(
        () => [
            ...priceInstances.map((inst) => ({
                ref: inst.ref as ItemPrice,
                label: `${inst.name} — ${inst.featureSlug}`,
                featureId: inst.featureId,
            })),
            ...priceManifests.map((manifest) => ({
                ref: manifest.ref as ItemPrice,
                label: `${manifest.name} [default] — ${manifest.slug}`,
                featureId: manifest.id,
            })),
        ],
        [priceInstances, priceManifests]
    );

    useEffect(() => {
        if (!token) return;
        let cancelled = false;

        async function loadAll() {
            const [itemsRes, catRes, manifests, instances] = await Promise.all([
                fetch("http://localhost:3000/items", { headers: getAuthHeaders() })
                    .then((r) => (r.ok ? r.json() : []))
                    .catch(() => []),
                fetch("http://localhost:3000/categories/", { headers: getAuthHeaders() })
                    .then((r) => (r.ok ? r.json() : []))
                    .catch(() => []),
                fetchFeatureManifests("price"),
                fetchFeatureInstances("price"),
            ]);

            if (cancelled) return;

            const normalizedItems: CatalogItemRow[] = Array.isArray(itemsRes)
                ? itemsRes.map((item: CatalogItemRow) => ({
                      id: String(item.id),
                      name: item.name,
                      price: item.price,
                      category: item.category,
                      sku: item.sku,
                      description: item.description,
                  }))
                : [];

            setMenuItems(normalizedItems);
            setCategories(Array.isArray(catRes) ? (catRes as CategoryOption[]) : []);
            setPriceManifests(manifests);
            setPriceInstances(instances);

            if (normalizedItems.length > 0) {
                const first = normalizedItems[0];
                setIsCreating(false);
                setEditingField({
                    id: first.id,
                    name: first.name,
                    category: getCategoryValue(first.category),
                    sku: first.sku ?? "",
                    description: first.description ?? "",
                    price: first.price,
                });
            }
        }

        void loadAll();
        return () => {
            cancelled = true;
        };
    }, [token]);

    function selectItem(item: CatalogItemRow) {
        setIsCreating(false);
        setEditingField({
            id: item.id,
            name: item.name,
            category: getCategoryValue(item.category),
            sku: item.sku ?? "",
            description: item.description ?? "",
            price: item.price,
        });
    }

    function startCreateNewItem() {
        setIsCreating(true);
        setEditingField({
            name: "",
            category: categories[0]?.id ?? "",
            sku: `SKU-${Math.floor(1000 + Math.random() * 9000)}`,
            description: "",
            price: 0,
        });
    }

    async function handleSave(e: React.FormEvent) {
        e.preventDefault();
        if (!editingField || !canWrite) return;
        if (!editingField.name.trim()) {
            pushToast("Item name cannot be empty", "warning");
            return;
        }

        setSaving(true);
        try {
            if (isCreating || !editingField.id) {
                const res = await fetch("http://localhost:3000/admin/items/add", {
                    method: "POST",
                    headers: {
                        "Content-Type": "application/json",
                        ...getAuthHeaders(),
                    },
                    body: JSON.stringify({
                        name: editingField.name.trim(),
                        price: editingField.price,
                        category: editingField.category,
                        sku: editingField.sku.trim() || undefined,
                        description: editingField.description.trim(),
                    }),
                });
                const json = (await res.json().catch(() => ({}))) as {
                    data?: CatalogItemRow;
                    error?: string;
                };
                if (!res.ok || !json.data) {
                    pushToast(json.error ?? "Failed to create item", "error");
                    return;
                }
                const created: CatalogItemRow = {
                    id: String(json.data.id),
                    name: json.data.name,
                    price: json.data.price,
                    category: json.data.category,
                    sku: json.data.sku,
                    description: json.data.description,
                };
                setMenuItems((prev) => [...prev, created]);
                selectItem(created);
                pushToast(`Created '${created.name}'`, "success");
            } else {
                const res = await fetch(`http://localhost:3000/items/${editingField.id}`, {
                    method: "PUT",
                    headers: {
                        "Content-Type": "application/json",
                        ...getAuthHeaders(),
                    },
                    body: JSON.stringify({
                        name: editingField.name.trim(),
                        price: editingField.price,
                        sku: editingField.sku.trim() || undefined,
                        description: editingField.description,
                    }),
                });
                const json = (await res.json().catch(() => ({}))) as {
                    data?: CatalogItemRow;
                    error?: string;
                };
                if (!res.ok) {
                    pushToast(json.error ?? "Failed to save item", "error");
                    return;
                }
                setMenuItems((prev) =>
                    prev.map((item) =>
                        item.id === editingField.id
                            ? {
                                  ...item,
                                  name: editingField.name.trim(),
                                  price: editingField.price,
                                  sku: editingField.sku.trim(),
                                  description: editingField.description,
                              }
                            : item
                    )
                );
                pushToast(`Saved '${editingField.name.trim()}'`, "success");
            }
        } finally {
            setSaving(false);
        }
    }

    async function handleDelete() {
        if (!editingField?.id || !canDelete) return;
        const res = await fetch(`http://localhost:3000/items/${editingField.id}`, {
            method: "DELETE",
            headers: getAuthHeaders(),
        });
        if (!res.ok) {
            const err = (await res.json().catch(() => ({}))) as { error?: string };
            pushToast(err.error ?? "Failed to delete item", "error");
            return;
        }
        const remaining = menuItems.filter((item) => item.id !== editingField.id);
        setMenuItems(remaining);
        pushToast(`Deleted '${editingField.name}'`, "success");
        if (remaining.length > 0) {
            selectItem(remaining[0]);
        } else {
            setEditingField(null);
            setIsCreating(false);
        }
    }

    const filteredItems = menuItems.filter((item) => {
        const q = searchQuery.trim().toLowerCase();
        if (!q) return true;
        return (
            item.name.toLowerCase().includes(q) ||
            (item.sku?.toLowerCase().includes(q) ?? false)
        );
    });

    const isFeaturePrice = editingField ? isFeatureRef(editingField.price, "price") : false;
    const selectedFeatureManifest = useMemo(() => {
        if (!editingField || !isFeatureRef(editingField.price, "price")) return null;
        const parsed = parseFeatureRef(editingField.price, "price");
        if (!parsed) return null;
        const inst = priceInstances.find((i) => i.id.toLowerCase() === parsed.uuid);
        const targetFeatureId = inst?.featureId ?? parsed.uuid;
        return priceManifests.find((m) => m.id.toLowerCase() === targetFeatureId.toLowerCase()) ?? null;
    }, [editingField, priceInstances, priceManifests]);

    return (
        <main className="h-full overflow-y-auto bg-slate-50 px-6 py-6">
            <div className="max-w-7xl mx-auto space-y-5">
                <h1 className="text-2xl font-bold text-slate-900 tracking-tight">Menu Editor</h1>

                <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
                    {/* Left Column: Searchable Catalog List */}
                    <section className="lg:col-span-4 rounded-2xl bg-white border border-slate-200 shadow-xs p-4 space-y-3">
                        <div className="flex items-center justify-between gap-2">
                            <h2 className="text-base font-bold text-slate-900">Catalog Items</h2>
                            {canWrite && (
                                <button
                                    type="button"
                                    onClick={startCreateNewItem}
                                    className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold transition cursor-pointer"
                                >
                                    + Add Item
                                </button>
                            )}
                        </div>

                        <input
                            type="search"
                            placeholder="Search items..."
                            value={searchQuery}
                            onChange={(e) => setSearchQuery(e.target.value)}
                            className="w-full px-3.5 py-2 rounded-xl bg-slate-50 border border-slate-200 text-sm focus:bg-white focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20"
                        />

                        <div className="space-y-2 max-h-[60vh] overflow-y-auto pr-0.5">
                            {filteredItems.length === 0 ? (
                                <div className="py-8 text-center text-xs text-slate-400">
                                    No catalog items found.
                                </div>
                            ) : (
                                filteredItems.map((item) => {
                                    const active = !isCreating && editingField?.id === item.id;
                                    const dynamic = isFeatureRef(item.price, "price");
                                    return (
                                        <button
                                            key={item.id}
                                            type="button"
                                            onClick={() => selectItem(item)}
                                            className={`w-full text-left rounded-xl px-3.5 py-3 border flex items-center justify-between gap-2 transition cursor-pointer ${
                                                active
                                                    ? "bg-indigo-50/70 border-indigo-400 shadow-xs"
                                                    : "bg-white border-slate-200 hover:bg-slate-50"
                                            }`}
                                        >
                                            <span className="text-sm font-medium text-slate-900 truncate">
                                                {item.name}
                                            </span>
                                            <span
                                                className={`shrink-0 px-2.5 py-0.5 rounded-full text-xs font-semibold tabular-nums ${
                                                    dynamic
                                                        ? "bg-amber-400/90 text-slate-950"
                                                        : "bg-amber-100 text-amber-950"
                                                }`}
                                            >
                                                {formatCatalogPriceLabel(item.price, featureCache)}
                                            </span>
                                        </button>
                                    );
                                })
                            )}
                        </div>
                    </section>

                    {/* Right Column: Edit / Create Form */}
                    <section className="lg:col-span-8 rounded-2xl bg-white border border-slate-200 shadow-xs p-6">
                        {!editingField ? (
                            <div className="py-16 text-center space-y-3">
                                <p className="text-sm text-slate-500">
                                    Select an item from the catalog or create a new one.
                                </p>
                                {canWrite && (
                                    <button
                                        type="button"
                                        onClick={startCreateNewItem}
                                        className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-semibold cursor-pointer"
                                    >
                                        + Add First Item
                                    </button>
                                )}
                            </div>
                        ) : (
                            <form onSubmit={(e) => void handleSave(e)} className="space-y-5">
                                <div>
                                    <h2 className="text-xl font-bold text-slate-900">
                                        {isCreating ? "Add Menu Item" : "Edit Menu Item"}
                                    </h2>
                                    {!isCreating && editingField.id && (
                                        <p className="text-xs font-mono text-slate-400 mt-0.5">
                                            Item ID ({editingField.id})
                                        </p>
                                    )}
                                </div>

                                <div>
                                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                                        Name
                                    </label>
                                    <input
                                        type="text"
                                        required
                                        disabled={!canWrite}
                                        placeholder="e.g. Honeycrisp Apples"
                                        value={editingField.name}
                                        onChange={(e) =>
                                            setEditingField({ ...editingField, name: e.target.value })
                                        }
                                        className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 disabled:bg-slate-100"
                                    />
                                </div>

                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                                    <div>
                                        <label className="block text-xs font-semibold text-slate-700 mb-1">
                                            Category
                                        </label>
                                        <select
                                            value={editingField.category}
                                            disabled={!canWrite}
                                            onChange={(e) =>
                                                setEditingField({
                                                    ...editingField,
                                                    category: e.target.value,
                                                })
                                            }
                                            className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm bg-white focus:border-indigo-500 disabled:bg-slate-100"
                                        >
                                            <option value="">Uncategorized</option>
                                            {categories.map((cat) => (
                                                <option key={cat.id} value={cat.id}>
                                                    {cat.name}
                                                </option>
                                            ))}
                                        </select>
                                    </div>
                                    <div>
                                        <label className="block text-xs font-semibold text-slate-700 mb-1">
                                            SKU
                                        </label>
                                        <input
                                            type="text"
                                            disabled={!canWrite}
                                            placeholder="PROD-1042"
                                            value={editingField.sku}
                                            onChange={(e) =>
                                                setEditingField({ ...editingField, sku: e.target.value })
                                            }
                                            className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm font-mono focus:border-indigo-500 disabled:bg-slate-100"
                                        />
                                    </div>
                                </div>

                                {/* Pricing Mode Segmented Control */}
                                <div className="space-y-3">
                                    <label className="block text-xs font-semibold text-slate-700">
                                        Pricing Mode
                                    </label>
                                    <div className="grid grid-cols-2 rounded-xl bg-slate-200/80 p-1">
                                        <button
                                            type="button"
                                            disabled={!canWrite}
                                            onClick={() =>
                                                setEditingField({ ...editingField, price: 0 })
                                            }
                                            className={`py-2 rounded-lg text-sm font-semibold transition cursor-pointer ${
                                                !isFeaturePrice
                                                    ? "bg-indigo-600 text-white shadow-sm"
                                                    : "text-slate-600 hover:text-slate-900"
                                            }`}
                                        >
                                            Fixed Price
                                        </button>
                                        <button
                                            type="button"
                                            disabled={!canWrite || priceFeatureOptions.length === 0}
                                            onClick={() => {
                                                const firstRef = priceFeatureOptions[0]?.ref;
                                                if (firstRef) {
                                                    setEditingField({
                                                        ...editingField,
                                                        price: firstRef,
                                                    });
                                                }
                                            }}
                                            className={`py-2 rounded-lg text-sm font-semibold transition cursor-pointer disabled:opacity-40 ${
                                                isFeaturePrice
                                                    ? "bg-indigo-600 text-white shadow-sm"
                                                    : "text-slate-600 hover:text-slate-900"
                                            }`}
                                        >
                                            Feature Price
                                        </button>
                                    </div>

                                    {isFeaturePrice ? (
                                        <div className="space-y-3">
                                            <div>
                                                <label className="block text-xs font-medium text-slate-600 mb-1">
                                                    Selected Feature Instance
                                                </label>
                                                <select
                                                    disabled={!canWrite}
                                                    value={
                                                        typeof editingField.price === "string"
                                                            ? editingField.price
                                                            : ""
                                                    }
                                                    onChange={(e) =>
                                                        setEditingField({
                                                            ...editingField,
                                                            price: e.target.value as ItemPrice,
                                                        })
                                                    }
                                                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm bg-white focus:border-indigo-500"
                                                >
                                                    {priceFeatureOptions.map((opt) => (
                                                        <option key={opt.ref} value={opt.ref}>
                                                            {opt.label}
                                                        </option>
                                                    ))}
                                                </select>
                                            </div>

                                            {/* Monospace Reference Preview Box */}
                                            <div className="rounded-xl bg-slate-900 text-slate-100 px-4 py-3 flex flex-wrap items-center justify-between gap-2">
                                                <code className="text-xs font-mono text-indigo-200 break-all">
                                                    {String(editingField.price)}
                                                </code>
                                                {selectedFeatureManifest?.uiMeta?.requiresInput && (
                                                    <span className="px-2.5 py-1 rounded-full bg-slate-800 border border-slate-700 text-[11px] font-medium text-amber-300">
                                                        Requires cashier input
                                                    </span>
                                                )}
                                            </div>

                                            <div className="flex justify-end">
                                                <Link
                                                    to="/features"
                                                    className="text-xs font-semibold text-indigo-600 hover:text-indigo-500"
                                                >
                                                    Manage in Feature Studio →
                                                </Link>
                                            </div>
                                        </div>
                                    ) : (
                                        <div>
                                            <label className="block text-xs font-medium text-slate-600 mb-1">
                                                Fixed Unit Price ($)
                                            </label>
                                            <input
                                                type="number"
                                                step="0.01"
                                                min="0"
                                                disabled={!canWrite}
                                                value={
                                                    typeof editingField.price === "number"
                                                        ? editingField.price
                                                        : 0
                                                }
                                                onChange={(e) =>
                                                    setEditingField({
                                                        ...editingField,
                                                        price: parseFloat(e.target.value) || 0,
                                                    })
                                                }
                                                className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm tabular-nums focus:border-indigo-500"
                                            />
                                        </div>
                                    )}
                                </div>

                                {/* Footer Actions */}
                                <div className="flex items-center justify-between pt-4 border-t border-slate-100">
                                    <div>
                                        {!isCreating && editingField.id && canDelete && (
                                            <button
                                                type="button"
                                                onClick={() => void handleDelete()}
                                                className="px-4 py-2 rounded-xl border border-rose-300 text-rose-700 hover:bg-rose-50 text-sm font-semibold transition cursor-pointer"
                                            >
                                                Delete Item
                                            </button>
                                        )}
                                    </div>
                                    {canWrite && (
                                        <button
                                            type="submit"
                                            disabled={saving}
                                            className="px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-sm font-semibold shadow-sm transition cursor-pointer"
                                        >
                                            {saving
                                                ? "Saving..."
                                                : isCreating
                                                    ? "Create Item"
                                                    : "Save Changes"}
                                        </button>
                                    )}
                                </div>
                            </form>
                        )}
                    </section>
                </div>
            </div>
        </main>
    );
}
