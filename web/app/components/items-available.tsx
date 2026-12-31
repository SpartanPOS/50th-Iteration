import { useEffect, useState } from 'react';
import gridStyles from './styling/Grid.module.css';
import {
    formatCatalogPriceLabel,
    isFeatureRef,
    type FeatureCatalogCache,
    type ItemPrice,
} from '~/features';

export interface Category {
    id: string;
    name: string;
}

export interface Item {
    id: string | number;
    name: string;
    category: string | { id: string; name?: string };
    quantity?: number;
    price: ItemPrice;
}

function getItemCategory(item: Item): string | undefined {
    if (typeof item.category === 'string') {
        return item.category;
    }

    return item.category?.id ?? item.category?.name;
}

function ItemElement({
    item,
    addToCart,
    featureCache,
}: {
    item: Item;
    addToCart: (item: Item) => void | Promise<void>;
    featureCache?: FeatureCatalogCache;
}) {
    const style: React.CSSProperties = {
        border: '1px solid #ccc',
        borderRadius: '8px',
        padding: '16px',
        margin: '8px',
        cursor: 'pointer',
        display: 'flex',
        flexDirection: 'column',
    };

    const isDynamic = isFeatureRef(item.price, 'price');
    const priceLabel = formatCatalogPriceLabel(item.price, featureCache);

    return (
        <div style={style} onClick={() => void addToCart(item)}>
            <div className='flex items-center justify-between gap-2'>
                <h3>{item.name}</h3>
                {isDynamic && (
                    <span className='text-[10px] px-1.5 py-0.5 rounded bg-amber-100 text-amber-900 font-medium'>
                        Feature
                    </span>
                )}
            </div>
            <div className='text-xs flex gap-4 mt-1'>
                {item.quantity !== undefined && (
                    <div>
                        <span>Quantity: <br />{item.quantity}</span>
                    </div>
                )}
                <div>
                    <span>Price: <br /> {priceLabel}</span>
                </div>
            </div>
        </div>
    );
}

function CategoryTabs({
    categories,
    activeCategory,
    setActiveCategory,
}: {
    categories: Category[];
    activeCategory: string;
    setActiveCategory: (categoryId: string) => void;
}) {
    return (
        <div>
            <ul
                className="flex flex-wrap text-sm font-medium text-center *:border *:border-solid *:border-neutral-300 *:rounded-t-lg *:bg-amber-100 text-body"
                data-tabs-toggle="#default-styled-tab-content"
                role="tablist"
            >
                {categories.map((category) => {
                    const tabId = `category-tab-${category.id}`;
                    const panelId = `category-panel-${category.id}`;
                    const isActive = activeCategory === category.id;

                    return (
                        <li className="me-2 has-active:bg-green-100" role="presentation" key={category.id}>
                            <button
                                type="button"
                                className={`inline-block px-4 py-3 rounded-base hover:text-heading hover:bg-neutral-secondary-soft ${isActive ? 'bg-neutral-secondary-soft text-heading font-semibold' : ''}`}
                                id={tabId}
                                role="tab"
                                aria-controls={panelId}
                                aria-selected={isActive}
                                onClick={() => setActiveCategory(category.id)}
                            >
                                {category.name}
                            </button>
                        </li>
                    );
                })}
            </ul>
        </div>
    );
}

function CategoryPanel({
    items,
    categories,
    activeCategory,
    addToCart,
    featureCache,
}: {
    items: Item[];
    categories: Category[];
    activeCategory: string;
    addToCart: (item: Item) => void | Promise<void>;
    featureCache?: FeatureCatalogCache;
}) {
    const gridStyle: React.CSSProperties = {
        display: 'grid',
        gridTemplateColumns: 'repeat(5, minmax(0, 1fr))',
        gridAutoFlow: 'row',
        gridAutoRows: 'minmax(100px, auto)',
        gap: '16px',
    };

    if (categories.length === 0) {
        return (
            <div className="mt-4" style={gridStyle}>
                {items.map((item) => (
                    <ItemElement
                        key={item.id}
                        item={item}
                        addToCart={addToCart}
                        featureCache={featureCache}
                    />
                ))}
            </div>
        );
    }

    return (
        <div className="mt-4">
            {categories.map((category) => {
                const isActive = activeCategory === category.id;
                const tabId = `category-tab-${category.id}`;
                const panelId = `category-panel-${category.id}`;
                const categoryItems = items.filter((item) => {
                    const itemCategory = getItemCategory(item);
                    return itemCategory === category.id || itemCategory === category.name;
                });

                return (
                    <div
                        key={category.id}
                        id={panelId}
                        role="tabpanel"
                        aria-labelledby={tabId}
                        hidden={!isActive}
                        style={isActive ? gridStyle : { display: 'none' }}
                        className={isActive ? 'grid grid-cols-5 gap-4 auto-rows-[minmax(100px,auto)]' : 'hidden'}
                    >
                        {categoryItems.map((item) => (
                            <ItemElement
                                key={item.id}
                                item={item}
                                addToCart={addToCart}
                                featureCache={featureCache}
                            />
                        ))}
                    </div>
                );
            })}
        </div>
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
    const [categories, setCategories] = useState<Category[]>([]);
    const [activeCategory, setActiveCategory] = useState('');

    useEffect(() => {
        let cancelled = false;
        const token = typeof window !== 'undefined' ? localStorage.getItem('token') : null;

        fetch('http://localhost:3000/categories/', {
            headers: token ? { Authorization: `Bearer ${token}` } : {},
        })
            .then((res) => (res.ok ? res.json() : []))
            .then((data: unknown) => {
                if (cancelled || !Array.isArray(data)) {
                    return;
                }

                setCategories(
                    data.map((category: Category) => ({
                        id: category.id,
                        name: category.name,
                    }))
                );
            })
            .catch((error) => {
                console.error('Failed to fetch categories:', error);
            });

        return () => {
            cancelled = true;
        };
    }, []);

    useEffect(() => {
        if (categories.length > 0 && !categories.some((category) => category.id === activeCategory)) {
            setActiveCategory(categories[0].id);
        }
    }, [categories, activeCategory]);

    return (
        <div className={`items-available ${gridStyles.mainView}`} id='items-available'>
            <CategoryTabs
                categories={categories}
                activeCategory={activeCategory}
                setActiveCategory={setActiveCategory}
            />
            <CategoryPanel
                items={items}
                categories={categories}
                activeCategory={activeCategory}
                addToCart={addToCart}
                featureCache={featureCache}
            />
        </div>
    );
}

export default ItemsAvailable;
