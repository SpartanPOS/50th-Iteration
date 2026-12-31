import react from "react";
import Button from "~/components/base/Button";
import styles from '~/components/styling/Grid.module.css';
import { Grid } from "~/components/grid";
import ClickableList from "~/components/base/clickable-list";
import LockScreen from "~/store/lock";
import {
    fetchFeatureInstances,
    fetchFeatureManifests,
    formatCatalogPriceLabel,
    isFeatureRef,
    type FeatureInstance,
    type FeatureManifest,
    type ItemPrice,
} from "~/features";

export default function MenuEditor() {

    interface ItemForm {
        id?: string;
        name: string;
        price: ItemPrice;
    }

    const [editingField, setEditingField] = react.useState<ItemForm | null>(null);
    const [menuItems, setMenuItems] = react.useState<{ id: string; name: string; price: ItemPrice }[]>([]);
    const [priceManifests, setPriceManifests] = react.useState<FeatureManifest[]>([]);
    const [priceInstances, setPriceInstances] = react.useState<FeatureInstance[]>([]);
    const [saveMessage, setSaveMessage] = react.useState<string | null>(null);

    const featureCache = react.useMemo(
        () => ({ manifests: priceManifests, instances: priceInstances }),
        [priceManifests, priceInstances]
    );

    async function getMenuItems(): Promise<{ id: string; name: string; price: ItemPrice }[]> {
        const token = localStorage.getItem('token');
        const data = await fetch("http://localhost:3000/items", {
            headers: token ? { Authorization: `Bearer ${token}` } : {},
        })
            .then(res => (res.ok ? res.json() : []))
            .then((items: { id: string; name: string; price: ItemPrice }[]) => {
                return Array.isArray(items)
                    ? items.map(item => ({ id: item.id, name: item.name, price: item.price }))
                    : [];
            });

        setEditingField(
            data.length > 0
                ? { name: data[0].name, price: data[0].price, id: data[0].id }
                : null
        );
        return data;
    }

    react.useEffect(() => {
        void getMenuItems().then(setMenuItems);
        void Promise.all([
            fetchFeatureManifests("price"),
            fetchFeatureInstances("price"),
        ]).then(([manifests, instances]) => {
            setPriceManifests(manifests);
            setPriceInstances(instances);
        });
    }, []);

    async function setEditItem(itemId: string) {
        const item = menuItems.find(entry => entry.id === itemId);
        if (item) {
            setEditingField({ name: item.name, price: item.price, id: item.id });
            setSaveMessage(null);
        } else {
            console.error(`Item with id ${itemId} not found`);
        }
    }

    async function saveEditingItem() {
        if (!editingField?.id) return;

        const res = await fetch(`http://localhost:3000/items/${editingField.id}`, {
            method: 'PUT',
            headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${localStorage.getItem('token')}`,
            },
            body: JSON.stringify({
                name: editingField.name,
                price: editingField.price,
            }),
        });

        if (res.ok) {
            setMenuItems(prev =>
                prev.map(item =>
                    item.id === editingField.id
                        ? { ...item, name: editingField.name, price: editingField.price }
                        : item
                )
            );
            setSaveMessage("Saved item changes.");
        } else {
            const err = await res.json().catch(() => ({ error: "Failed to save" })) as { error?: string };
            setSaveMessage(err.error ?? "Failed to save item.");
        }
    }

    function MenuList() {
        return (
            <ClickableList interact={index => void setEditItem(menuItems[index].id)}>
                {menuItems.map(item => (
                    <div key={item.id} className="flex justify-between gap-2">
                        <span>{item.name}</span>
                        <span>{formatCatalogPriceLabel(item.price, featureCache)}</span>
                    </div>
                ))}
            </ClickableList>
        );
    }

    async function deleteItem() {
        if (editingField && editingField.id) {
            await fetch(`http://localhost:3000/items/${editingField.id}`, {
                method: 'DELETE',
                headers: {
                    'Authorization': `Bearer ${localStorage.getItem('token')}`,
                },
            });
            console.log(`Deleted item with id ${editingField.id}`);
            setMenuItems(prevItems => prevItems.filter(item => item.id !== editingField.id));
            setEditingField(null);
        } else {
            console.error('No item selected for deletion');
        }
    }

    function ActionButtons() {
        return (
            <div className={` ${styles.sideActions} grid grid-cols-2 grid-rows-3 gap-2 max-h-100 `} id='side-actions'>
                <Button type="button" className="bg-blue-500 text-white px-4 py-2 rounded">Add Item</Button>
                <Button type="button" onClick={() => void deleteItem()} className="bg-red-500 text-white px-4 py-2 rounded">Delete Item</Button>
                <Button type="button" onClick={() => void saveEditingItem()} className="bg-green-500 text-white px-4 py-2 rounded">Save Item</Button>
            </div>
        );
    }

    const isFeaturePrice = editingField ? isFeatureRef(editingField.price, "price") : false;
    const priceFeatureOptions = [
        ...priceInstances.map(inst => ({ ref: inst.ref, label: `${inst.name} (${inst.featureSlug})` })),
        ...priceManifests.map(manifest => ({ ref: manifest.ref, label: `${manifest.name} [default]` })),
    ];

    function ItemEditForm() {
        return (
            <div className={`p-4 border rounded ${styles.mainView}`}>
                <h2 className="text-2xl font-bold mb-4">Edit Menu Item</h2>
                <form className="space-y-4" onSubmit={e => e.preventDefault()}>
                    <div>
                        <label className="block mb-1">Name</label>
                        <input
                            type="text"
                            className="w-full p-2 border rounded"
                            value={editingField?.name || ''}
                            onChange={(e) => setEditingField({ ...editingField, name: e.target.value } as ItemForm)}
                        />
                    </div>

                    <div>
                        <label className="block mb-1">Pricing Mode</label>
                        <div className="flex gap-2 mb-2">
                            <button
                                type="button"
                                className={`px-3 py-1 border rounded ${!isFeaturePrice ? 'bg-blue-600 text-white' : ''}`}
                                onClick={() => {
                                    if (editingField) {
                                        setEditingField({ ...editingField, price: 0 });
                                    }
                                }}
                            >
                                Fixed Price
                            </button>
                            <button
                                type="button"
                                className={`px-3 py-1 border rounded ${isFeaturePrice ? 'bg-blue-600 text-white' : ''}`}
                                onClick={() => {
                                    if (editingField) {
                                        const firstRef = priceFeatureOptions[0]?.ref;
                                        if (firstRef) {
                                            setEditingField({ ...editingField, price: firstRef as ItemPrice });
                                        }
                                    }
                                }}
                                disabled={priceFeatureOptions.length === 0}
                            >
                                Feature Price
                            </button>
                        </div>

                        {isFeaturePrice ? (
                            <select
                                className="w-full p-2 border rounded"
                                value={typeof editingField?.price === 'string' ? editingField.price : ''}
                                onChange={(e) => {
                                    if (editingField) {
                                        setEditingField({ ...editingField, price: e.target.value as ItemPrice });
                                    }
                                }}
                            >
                                {priceFeatureOptions.map(opt => (
                                    <option key={opt.ref} value={opt.ref}>
                                        {opt.label} — {opt.ref}
                                    </option>
                                ))}
                            </select>
                        ) : (
                            <input
                                type="number"
                                step="0.01"
                                className="w-full p-2 border rounded"
                                value={typeof editingField?.price === 'number' ? editingField.price : 0}
                                onChange={(e) => {
                                    if (editingField) {
                                        setEditingField({
                                            ...editingField,
                                            price: parseFloat(e.target.value) || 0,
                                        });
                                    }
                                }}
                            />
                        )}
                    </div>

                    {saveMessage && <div className="text-sm text-neutral-700">{saveMessage}</div>}
                    <ActionButtons />
                </form>
            </div>
        );
    }

    return (
        <Grid>
            <LockScreen />
            <MenuList />
            <ItemEditForm />
        </Grid>
    );
}
