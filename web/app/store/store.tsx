import { useEffect, useMemo, useState } from 'react';
import ItemsAvailable from '../components/items-available';
import type { Item } from '../components/items-available';
import SideActions from '../components/side-actions';
import SideCart, { type CartDiscount, type CartItem } from '../components/side-cart';
import styles from './styling/store.module.css';
import { Grid } from '~/components/grid';
import LockScreen from './lock';
import {
	BUILTIN_FEATURE_IDS,
	executeSideActionFeature,
	fetchFeatureInstances,
	fetchFeatureManifests,
	fetchSideActionSlots,
	formatFeatureRef,
	getAuthHeaders,
	resolveItemPriceForCart,
	type CartPatch,
	type FeatureInstance,
	type FeatureManifest,
	type SideActionSlot,
} from '~/features';

const FALLBACK_SIDE_ACTIONS: SideActionSlot[] = [
	{
		id: 'fallback-discount',
		label: '10% Discount',
		ref: formatFeatureRef('action', BUILTIN_FEATURE_IDS.cartDiscountAction),
		order: 0,
		variant: 'primary',
	},
	{
		id: 'fallback-void',
		label: 'Void Cart',
		ref: formatFeatureRef('action', BUILTIN_FEATURE_IDS.voidCartAction),
		order: 1,
		variant: 'danger',
	},
];

function Store() {
	const [cartItems, setCartItems] = useState<CartItem[]>([]);
	const [sampleItems, setSampleItems] = useState<Item[]>([]);
	const [showPayScreen, setShowPayScreen] = useState(false);
	const [activeCartKey, setActiveCartKey] = useState<string | null>(null);
	const [discount, setDiscount] = useState<CartDiscount | null>(null);
	const [statusMessage, setStatusMessage] = useState<string | null>(null);
	const [manifests, setManifests] = useState<FeatureManifest[]>([]);
	const [instances, setInstances] = useState<FeatureInstance[]>([]);
	const [sideActions, setSideActions] = useState<SideActionSlot[]>(FALLBACK_SIDE_ACTIONS);

	const featureCache = useMemo(
		() => ({ manifests, instances }),
		[manifests, instances]
	);

	useEffect(() => {
		let cancelled = false;

		fetch('http://localhost:3000/items', {
			headers: getAuthHeaders(),
		})
			.then(response => (response.ok ? response.json() : []))
			.then(items => {
				if (!cancelled && Array.isArray(items)) {
					setSampleItems(items as Item[]);
				}
			})
			.catch(error => {
				console.error('Failed to fetch items:', error);
			});

		void Promise.all([
			fetchFeatureManifests(),
			fetchFeatureInstances(),
			fetchSideActionSlots(),
		])
			.then(([loadedManifests, loadedInstances, loadedActions]) => {
				if (cancelled) return;
				setManifests(loadedManifests);
				setInstances(loadedInstances);
				if (loadedActions.length > 0) {
					setSideActions(loadedActions);
				}
			})
			.catch(error => {
				console.error('Failed to load feature metadata:', error);
			});

		return () => {
			cancelled = true;
		};
	}, []);

	function notify(message: string, isError = false) {
		setStatusMessage(isError ? `Error: ${message}` : message);
	}

	async function addToCart(item: Item) {
		const resolved = await resolveItemPriceForCart(item, featureCache);
		if (resolved.cancelled) {
			return;
		}
		if (resolved.error || resolved.unitPrice === undefined) {
			notify(resolved.error ?? 'Failed to resolve item price', true);
			return;
		}

		const addedQuantity = item.quantity ?? 1;
		const inputSignature = resolved.featureInput ? JSON.stringify(resolved.featureInput) : '';
		const cartKey = inputSignature ? `${item.id}::${inputSignature}` : String(item.id);

		setCartItems(previousItems => {
			if (previousItems.find(i => i.cartKey === cartKey)) {
				return previousItems.map(i =>
					i.cartKey === cartKey ? { ...i, quantity: i.quantity + addedQuantity } : i
				);
			}

			return [
				...previousItems,
				{
					cartKey,
					id: item.id,
					name: item.name,
					quantity: addedQuantity,
					price: resolved.unitPrice!,
					priceRef: resolved.priceRef,
					priceDisplayLabel: resolved.displayLabel,
					featureInput: resolved.featureInput,
				},
			];
		});
	}

	function updateQuantity(cartKey: string, delta: number) {
		setCartItems(previousItems =>
			previousItems
				.map(item => {
					if (item.cartKey === cartKey) {
						const newQuantity = item.quantity + delta;
						if (newQuantity <= 0) {
							return null;
						}
						return { ...item, quantity: newQuantity };
					}
					return item;
				})
				.filter((item): item is CartItem => item !== null)
		);
	}

	function removeItem(cartKey: string) {
		setCartItems(previousItems => previousItems.filter(item => item.cartKey !== cartKey));
	}

	function applyCartPatch(patch: CartPatch) {
		if (patch.clearCart) {
			setCartItems([]);
			setDiscount(null);
			setActiveCartKey(null);
			return;
		}
		if (patch.discountPercent !== undefined) {
			setDiscount({
				percent: patch.discountPercent,
				amount: patch.discountAmount ?? 0,
				label: patch.discountLabel ?? `${patch.discountPercent}% Discount`,
			});
		}
	}

	async function handleActionClick(slot: SideActionSlot) {
		await executeSideActionFeature(
			slot,
			{
				cart: cartItems.map(line => ({
					itemId: String(line.id),
					name: line.name,
					quantity: line.quantity,
					unitPrice: line.price,
					priceRef: line.priceRef,
					featureInput: line.featureInput,
				})),
				activeItemId: activeCartKey,
				applyCartPatch,
				notify,
			},
			featureCache
		);
	}

	function PayScreen() {
		return (
			<div className={styles.payScreen} id='pay-screen'>
				<h2>Payment Screen</h2>
				<p>Processing payment with server-verified pricing...</p>
				<button onClick={() => {
					console.log('Payment processed');
				}}>Process Payment</button>
			</div>
		);
	}

	async function handlePayNow() {
		setShowPayScreen(true);
		const intent = await fetch('http://localhost:3000/tx/new', {
			method: 'POST',
			headers: {
				'Content-Type': 'application/json',
				...getAuthHeaders(),
			},
			body: JSON.stringify({
				items: cartItems.map(line => ({
					itemId: String(line.id),
					quantity: line.quantity,
					featureInput: line.featureInput,
				})),
				discountPercent: discount?.percent ?? 0,
			}),
		});
		const intentData = await intent.json();
		if (!intent.ok) {
			setShowPayScreen(false);
			notify(intentData.error ?? 'Failed to initialize transaction', true);
			return;
		}
		console.log('Payment Intent created:', intentData);

		await fetch('http://localhost:3000/tx/simulate', {
			method: 'POST',
			headers: {
				'Content-Type': 'application/json',
				...getAuthHeaders(),
			},
			body: JSON.stringify({
				payment_intent_id: intentData.data,
				card_number: '4242424242424242',
				reader_id: intentData.reader_id,
			}),
		});

		const processResponse = await fetch('http://localhost:3000/tx/process', {
			method: 'POST',
			headers: {
				'Content-Type': 'application/json',
				...getAuthHeaders(),
			},
			body: JSON.stringify({
				payment_intent_id: intentData.data,
				reader_id: intentData.reader_id,
			}),
		});

		const processData = await processResponse.json();
		console.log('Reader payment completed:', processData);

		setTimeout(() => {
			setShowPayScreen(false);
			setCartItems([]);
			setDiscount(null);
		}, 3000);
	}

	return (
		<div id='top-container'>
			<LockScreen />
			<Grid>
				<SideCart
					items={cartItems}
					discount={discount}
					updateQuantity={updateQuantity}
					removeItem={removeItem}
					onActiveItemChange={setActiveCartKey}
				/>
				<SideActions
					actions={sideActions}
					onActionClick={handleActionClick}
					handlePayNow={handlePayNow}
					statusMessage={statusMessage}
				/>
				{showPayScreen ? (
					<PayScreen />
				) : (
					<ItemsAvailable
						items={sampleItems}
						addToCart={addToCart}
						featureCache={featureCache}
					/>
				)}
			</Grid>
		</div>
	);
}

export { Store };
