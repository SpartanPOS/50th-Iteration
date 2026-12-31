import { useEffect, useState } from "react";
import gridStyles from "./styling/Grid.module.css";
import { useAuth } from "~/context/auth";
import {
    formatCatalogPriceLabel,
    getAuthHeaders,
    isFeatureRef,
    type FeatureCatalogCache,
    type ItemPrice,
} from "~/features";

export interface Category {
    id: string;
    name: string;
}

export interface Item {
    id: string | number;
    name: string;
    category: string | { id: string; name?: string };
    quantity?: number;
    sku?: string;
    description?: string;
    price: ItemPrice;
}

function getItemCategory(item: Item): string | undefined {
    if (typeof item.category === "string") {
        return item.category;
    }
    return item.category?.id ?? item.category?.name;
}

function ItemCard({
    item,
    addToCart,
    featureCache,
}: {
    item: Item;
    addToCart: (item: Item) => void | Promise<void>;
    featureCache?: FeatureCatalogCache;
}) {
    const isDynamic = isFeatureRef(item.price, "price");
    const priceLabel = formatCatalogPriceLabel(item.price, featureCache);

    return (
        <button
            type="button"
            onClick={() => void addToCart(item)}
            className="group relative text-left rounded-xl bg-white border border-slate-200 hover:border-indigo-400 hover:shadow-md active:scale-[0.98] transition p-4 flex flex-col justify-between min-h-[124px] cursor-pointer"
        >
            <div className="flex items-start justify-between gap-2">
                <h3 className="text-sm font-semibold text-slate-900 group-hover:text-indigo-700 leading-snug line-clamp-2">
                    {item.name}
                </h3>
                {isDynamic && (
                    <span className="shrink-0 text-[10px] uppercase tracking-wider px-2 py-0.5 rounded-full bg-amber-100 text-amber-900 border border-amber-300/80 font-semibold">
                        Feature
                    </span>
                )}
            </div>

            {item.description && (
                <p className="text-xs text-slate-500 line-clamp-1 mt-1">{item.description}</p>
            )}

            <div className="flex items-center justify-between gap-2 mt-4 pt-2 border-t border-slate-100">
                <span
                    className={`text-sm font-bold tabular-nums ${
                        isDynamic
                            ? "px-2 py-0.5 rounded-md bg-amber-50 text-amber-900 border border-amber-200"
                            : "text-slate-900"
                    }`}
                >
                    {priceLabel}
                </span>
                {item.sku && (
                    <span className="text-[10px] font-mono text-slate-400 truncate max-w-[90px]">
                        {item.sku}
                    </span>
                )}
            </div>
        </button>
    );
}

function ItemsAvailable({
    items,
    addToCart,
    featureCache,
}: {
    items: Item[];
    addToCart: (item: Item) => void | Promise<void>;
    featureCache?: FeatureCatalogCache;
}) {
    const { token } = useAuth();
    const [categories, setCategories] = useState<Category[]>([]);
    const [activeCategory, setActiveCategory] = useState<string>("__all__");
    const [searchQuery, setSearchQuery] = useState("");

    useEffect(() => {
        if (!token) return;
        let cancelled = false;

        fetch("http://localhost:3000/categories/", {
            headers: getAuthHeaders(),
        })
            .then((res) => (res.ok ? res.json() : []))
            .then((data: unknown) => {
                if (cancelled || !Array.isArray(data)) return;
                setCategories(
                    data.map((category: Category) => ({
                        id: category.id,
                        name: category.name,
                    }))
                );
            })
            .catch((error) => {
                console.error("Failed to fetch categories:", error);
            });

        return () => {
            cancelled = true;
        };
    }, [token]);

    const normalizedSearch = searchQuery.trim().toLowerCase();
    const visibleItems = items.filter((item) => {
        if (activeCategory !== "__all__") {
            const cat = categories.find((c) => c.id === activeCategory);
            const itemCat = getItemCategory(item);
            if (itemCat !== activeCategory && (!cat || itemCat !== cat.name)) {
                return false;
            }
        }
        if (normalizedSearch) {
            const nameMatch = item.name.toLowerCase().includes(normalizedSearch);
            const skuMatch = item.sku?.toLowerCase().includes(normalizedSearch) ?? false;
            if (!nameMatch && !skuMatch) return false;
        }
        return true;
    });

    return (
        <section
            className={`items-available ${gridStyles.mainView} flex flex-col bg-slate-50 p-5`}
            id="items-available"
        >
            {/* Header & Search */}
            <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
                <div>
                    <h2 className="text-lg font-bold text-slate-900">Catalog</h2>
                    <p className="text-xs text-slate-500">
                        Tap an item to add to cart — amber badges resolve dynamically via feature modules
                    </p>
                </div>
                <input
                    type="search"
                    placeholder="Search items or SKU..."
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    className="w-full sm:w-64 px-3.5 py-2 rounded-xl bg-white border border-slate-200 text-sm text-slate-900 placeholder-slate-400 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20"
                />
            </div>

            {/* Category Pill Bar */}
            <div className="flex flex-wrap items-center gap-2 pb-4 border-b border-slate-200" role="tablist">
                <button
                    type="button"
                    role="tab"
                    aria-selected={activeCategory === "__all__"}
                    onClick={() => setActiveCategory("__all__")}
                    className={`px-3.5 py-1.5 rounded-full text-xs font-semibold transition cursor-pointer ${
                        activeCategory === "__all__"
                            ? "bg-slate-900 text-amber-300 shadow-sm"
                            : "bg-white text-slate-600 border border-slate-200 hover:bg-slate-100"
                    }`}
                >
                    All Items ({items.length})
                </button>
                {categories.map((category) => {
                    const isActive = activeCategory === category.id;
                    return (
                        <button
                            key={category.id}
                            type="button"
                            role="tab"
                            aria-selected={isActive}
                            onClick={() => setActiveCategory(category.id)}
                            className={`px-3.5 py-1.5 rounded-full text-xs font-semibold transition cursor-pointer ${
                                isActive
                                    ? "bg-slate-900 text-amber-300 shadow-sm"
                                    : "bg-white text-slate-600 border border-slate-200 hover:bg-slate-100"
                            }`}
                        >
                            {category.name}
                        </button>
                    );
                })}
            </div>

            {/* Product Grid */}
            <div className="flex-1 min-h-0 overflow-y-auto pt-4 pr-1">
                {visibleItems.length === 0 ? (
                    <div className="h-full flex flex-col items-center justify-center text-center text-slate-400 py-12">
                        <div className="text-sm font-medium text-slate-500">No items match this filter</div>
                        <p className="text-xs mt-1">
                            Add items in Menu Editor or clear your search filter.
                        </p>
                    </div>
                ) : (
                    <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-3.5">
                        {visibleItems.map((item) => (
                            <ItemCard
                                key={item.id}
                                item={item}
                                addToCart={addToCart}
                                featureCache={featureCache}
                            />
                        ))}
                    </div>
                )}
            </div>
        </section>
    );
}

export default ItemsAvailable;
